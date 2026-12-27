import { describe, expect, it, vi } from 'vitest';
import {
  CLOUD_PROVIDERS,
  CloudBrainUnavailableError,
  askCloud,
  buildChatBody,
  describeHttpFailure,
  extractText,
  usableProviders,
  type FetchLike,
} from '@/lib/online/cloudBrain';

const MESSAGES = [
  { role: 'system' as const, content: 'You are JARVIS.' },
  { role: 'user' as const, content: 'What time is it?' },
];

const reply = (text: string) => JSON.stringify({ choices: [{ message: { content: text } }] });

/** A scripted fake network: each provider host answers as instructed. */
function fakeFetch(script: Record<string, { status?: number; body?: string; hang?: boolean; throws?: string }>) {
  const calls: { url: string; auth: string; body: Record<string, unknown> }[] = [];
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization ?? '', body: JSON.parse(init.body) });
    const host = new URL(url).host;
    const step = script[host];
    if (!step) throw new Error(`unexpected host ${host}`);
    if (step.throws) throw new Error(step.throws);
    if (step.hang) return new Promise(() => undefined);
    const status = step.status ?? 200;
    return { ok: status >= 200 && status < 300, status, text: async () => step.body ?? '' };
  };
  return { impl, calls };
}

const CEREBRAS = 'api.cerebras.ai';
const GROQ = 'api.groq.com';
const GEMINI = 'generativelanguage.googleapis.com';

describe('cloud brain failover', () => {
  it('answers from the first provider that works', async () => {
    const net = fakeFetch({ [GROQ]: { body: reply('It is nine.') } });
    const answer = await askCloud({ messages: MESSAGES, mode: 'fast', keys: { cerebras: 'k1', groq: 'k2' }, fetchImpl: net.impl });

    expect(answer.text).toBe('It is nine.');
    expect(answer.provider).toBe('groq');
    expect(net.calls).toHaveLength(1);
  });

  it('fails over Groq → Cerebras → Gemini in that order (Gemini only when allowed)', async () => {
    const net = fakeFetch({
      [GROQ]: { status: 429 },
      [CEREBRAS]: { status: 503 },
      [GEMINI]: { body: reply('Gemini here.') },
    });
    const answer = await askCloud({
      messages: MESSAGES,
      mode: 'fast',
      keys: { cerebras: 'a', groq: 'b', gemini: 'c' },
      fetchImpl: net.impl,
      allowTraining: true,
    });

    expect(net.calls.map((call) => new URL(call.url).host)).toEqual([GROQ, GROQ, CEREBRAS, GEMINI]);
    expect(answer.provider).toBe('gemini');
    expect(answer.attempts.map((attempt) => [attempt.provider, attempt.ok, attempt.error])).toEqual([
      ['groq', false, 'rate limited'],
      ['groq', false, 'rate limited'],
      ['cerebras', false, 'provider error 503'],
      ['gemini', true, undefined],
    ]);
  });

  it('never sends to a provider that trains on prompts unless the owner allows it', async () => {
    const net = fakeFetch({ [GROQ]: { status: 429 } });
    const failure = await askCloud({ messages: MESSAGES, mode: 'fast', keys: { groq: 'a', gemini: 'c' }, fetchImpl: net.impl }).catch(
      (error: unknown) => error,
    );
    expect(new Set(net.calls.map((call) => new URL(call.url).host))).toEqual(new Set([GROQ]));
    expect(failure).toBeInstanceOf(CloudBrainUnavailableError);
  });

  it('a Gemini-only key does nothing until it is allowed', async () => {
    const net = fakeFetch({ [GEMINI]: { body: reply('ok') } });
    const failure = await askCloud({ messages: MESSAGES, mode: 'fast', keys: { gemini: 'c' }, fetchImpl: net.impl }).catch((error: unknown) => error);
    expect((failure as Error).message).toBe('CLOUD_NO_KEYS');
    expect(net.calls).toHaveLength(0);
  });

  it('skips a provider the owner has no key for, rather than sending an empty key', async () => {
    const net = fakeFetch({ [GROQ]: { body: reply('Groq answered.') } });
    await askCloud({ messages: MESSAGES, mode: 'fast', keys: { groq: 'only-groq', cerebras: '   ' }, fetchImpl: net.impl });

    expect(net.calls).toHaveLength(1);
    expect(net.calls[0]!.auth).toBe('Bearer only-groq');
  });

  it('moves on from a provider that hangs, instead of hanging the assistant', async () => {
    const net = fakeFetch({ [GROQ]: { hang: true }, [CEREBRAS]: { body: reply('Fast fallback.') } });
    const answer = await askCloud({
      messages: MESSAGES,
      mode: 'fast',
      keys: { cerebras: 'a', groq: 'b' },
      fetchImpl: net.impl,
      timeoutMs: 20,
    });

    expect(answer.provider).toBe('cerebras');
    expect(answer.attempts[0]).toMatchObject({ provider: 'groq', ok: false, error: 'timed out' });
  });

  it('treats an empty reply as a failure, so it never speaks silence', async () => {
    const net = fakeFetch({ [GROQ]: { body: reply('   ') }, [CEREBRAS]: { body: reply('Real answer.') } });
    const answer = await askCloud({ messages: MESSAGES, mode: 'fast', keys: { cerebras: 'a', groq: 'b' }, fetchImpl: net.impl });
    expect(answer.text).toBe('Real answer.');
  });

  it('survives a network error on one provider', async () => {
    const net = fakeFetch({ [GROQ]: { throws: 'Network request failed' }, [CEREBRAS]: { body: reply('OK.') } });
    const answer = await askCloud({ messages: MESSAGES, mode: 'fast', keys: { cerebras: 'a', groq: 'b' }, fetchImpl: net.impl });
    expect(answer.attempts[0]!.error).toBe('Network request failed');
  });

  it('names every provider and its reason when all of them fail', async () => {
    const net = fakeFetch({ [CEREBRAS]: { status: 401 }, [GROQ]: { status: 404 } });
    const failure = await askCloud({ messages: MESSAGES, mode: 'fast', keys: { cerebras: 'a', groq: 'b' }, fetchImpl: net.impl }).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(CloudBrainUnavailableError);
    expect((failure as Error).message).toContain('cerebras (key rejected)');
    expect((failure as Error).message).toContain('groq (model not found');
  });

  it('refuses to call anything when no key is configured', async () => {
    const net = fakeFetch({});
    const failure = await askCloud({ messages: MESSAGES, mode: 'fast', keys: {}, fetchImpl: net.impl }).catch((error: unknown) => error);
    expect((failure as Error).message).toBe('CLOUD_NO_KEYS');
    expect(net.calls).toHaveLength(0);
  });

  it('uses the owner\'s model override, and the default otherwise', async () => {
    const net = fakeFetch({ [GROQ]: { body: reply('ok') } });
    await askCloud({
      messages: MESSAGES,
      mode: 'fast',
      keys: { groq: 'k' },
      models: { groq: 'llama-3.1-8b-instant' },
      fetchImpl: net.impl,
    });
    expect(net.calls[0]!.body.model).toBe('llama-3.1-8b-instant');

    const defaults = fakeFetch({ [CEREBRAS]: { body: reply('ok') } });
    await askCloud({ messages: MESSAGES, mode: 'fast', keys: { cerebras: 'k' }, fetchImpl: defaults.impl });
    expect(defaults.calls[0]!.body.model).toBe(CLOUD_PROVIDERS.find((provider) => provider.id === 'cerebras')!.defaultModel);
  });
});

describe('cloud brain request and response', () => {
  it('sends the same prompt the local brain would get, not streamed', () => {
    const body = buildChatBody('m', MESSAGES, 'fast');
    expect(body.messages).toBe(MESSAGES);
    expect(body.stream).toBe(false);
    expect(typeof body.max_tokens).toBe('number');
  });

  it('extracts the assistant text and rejects malformed or empty responses', () => {
    expect(extractText(reply('  hello  '))).toBe('hello');
    expect(() => extractText('<html>bad gateway</html>')).toThrow('malformed response');
    expect(() => extractText(JSON.stringify({ choices: [] }))).toThrow('empty reply');
  });

  it('explains HTTP failures in words the owner can act on', () => {
    expect(describeHttpFailure(401)).toBe('key rejected');
    expect(describeHttpFailure(429)).toBe('rate limited');
    expect(describeHttpFailure(404)).toMatch(/model not found/);
    expect(describeHttpFailure(502)).toBe('provider error 502');
  });

  it('keeps the provider order Groq, Cerebras, Gemini; Gemini only when training is allowed', () => {
    expect(CLOUD_PROVIDERS.map((provider) => provider.id)).toEqual(['groq', 'cerebras', 'gemini']);
    expect(usableProviders({ gemini: 'x', cerebras: 'y' }).map((provider) => provider.id)).toEqual(['cerebras']);
    expect(usableProviders({ gemini: 'x', cerebras: 'y' }, true).map((provider) => provider.id)).toEqual(['cerebras', 'gemini']);
  });
});


describe('cloud turn cancellation and reasoning', () => {
  const input = { messages: MESSAGES, mode: 'fast' as const, keys: { groq: 'a', cerebras: 'b' } };

  it('refuses an already cancelled turn without sending a request', async () => {
    const abort = new AbortController();
    abort.abort();
    const fetchImpl = vi.fn<FetchLike>();
    await expect(askCloud({ ...input, signal: abort.signal, fetchImpl })).rejects.toThrow('TURN_CANCELLED');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('cancels a hanging fetch and never tries the next provider', async () => {
    const abort = new AbortController();
    let requestSignal: AbortSignal | undefined;
    const fetchImpl = vi.fn<FetchLike>((_, init) => {
      requestSignal = init.signal;
      return new Promise(() => undefined);
    });
    const answer = askCloud({ ...input, signal: abort.signal, fetchImpl });
    const rejected = expect(answer).rejects.toThrow('TURN_CANCELLED');
    abort.abort();
    await rejected;
    expect(requestSignal?.aborted).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('cancels while reading the body, even if the transport ignores abort', async () => {
    const abort = new AbortController();
    const text = vi.fn(() => new Promise<string>(() => undefined));
    const fetchImpl = vi.fn<FetchLike>(async () => ({ ok: true, status: 200, text }));
    const answer = askCloud({ ...input, signal: abort.signal, fetchImpl });
    const rejected = expect(answer).rejects.toThrow('TURN_CANCELLED');
    await vi.waitFor(() => expect(text).toHaveBeenCalledTimes(1));
    abort.abort();
    await rejected;
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('uses the total turn deadline instead of allowing another provider budget', async () => {
    const net = fakeFetch({ [GROQ]: { hang: true } });
    await expect(askCloud({ ...input, deadlineAt: Date.now() + 20, timeoutMs: 1000, fetchImpl: net.impl }))
      .rejects.toThrow('TURN_DEADLINE');
    expect(net.calls).toHaveLength(1);
  });

  it('rejects an expired deadline before making a request', async () => {
    const net = fakeFetch({});
    await expect(askCloud({ ...input, deadlineAt: 10, now: () => 10, fetchImpl: net.impl })).rejects.toThrow('TURN_DEADLINE');
    expect(net.calls).toHaveLength(0);
  });

  it('fails over a reasoning-only answer instead of restoring hidden text', async () => {
    const net = fakeFetch({ [GROQ]: { body: reply('<think>private reasoning</think>') }, [CEREBRAS]: { body: reply('Hello.') } });
    const answer = await askCloud({ ...input, fetchImpl: net.impl });
    expect(answer.text).toBe('Hello.');
    expect(answer.provider).toBe('cerebras');
  });

  it('filters nested reasoning before returning display or speech text', () => {
    expect(extractText(reply('<think>outer<think>inner</think>still hidden</think>Hello.'))).toBe('Hello.');
    expect(() => extractText(reply('<think>unfinished'))).toThrow('empty reply after reasoning filter');
  });
});

describe('retired and exhausted models', () => {
  const scripted = (statusByModel: Record<string, number>) => {
    const models: string[] = [];
    const fetchImpl: FetchLike = async (_, init) => {
      const { model } = JSON.parse(init.body) as { model: string };
      models.push(model);
      const status = statusByModel[model] ?? 200;
      return { ok: status === 200, status, text: async () => reply('Here.') };
    };
    return { fetchImpl, models };
  };

  it('ships no default that its provider has shut down', () => {
    for (const provider of CLOUD_PROVIDERS) {
      for (const model of [provider.defaultModel, ...provider.fallbackModels]) expect(model).not.toMatch(/llama-3\.3|gemini-2\.5/);
    }
  });

  it.each([400, 404, 429])('tries the next model on the same key after HTTP %i', async (status) => {
    const net = scripted({ 'llama-3.3-70b-versatile': status, 'openai/gpt-oss-120b': status });
    const answer = await askCloud({ messages: MESSAGES, mode: 'fast', keys: { groq: 'k' }, models: { groq: 'llama-3.3-70b-versatile' }, fetchImpl: net.fetchImpl });
    expect(net.models).toEqual(['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
    expect(answer.model).toBe('openai/gpt-oss-20b');
  });

  it('does not repeat a rejected key on every model', async () => {
    const net = scripted({ 'openai/gpt-oss-120b': 401 });
    await expect(askCloud({ messages: MESSAGES, mode: 'fast', keys: { groq: 'k' }, fetchImpl: net.fetchImpl })).rejects.toThrow('key rejected');
    expect(net.models).toHaveLength(1);
  });

  it('gives a reasoning model room to finish its spoken answer', () => {
    const plain = buildChatBody('m', MESSAGES, 'fast');
    const reasoning = buildChatBody('openai/gpt-oss-120b', MESSAGES, 'fast');
    expect(reasoning.reasoning_effort).toBe('low');
    expect(plain).not.toHaveProperty('reasoning_effort');
    expect(reasoning.max_tokens as number).toBeGreaterThan(plain.max_tokens as number);
  });
});
