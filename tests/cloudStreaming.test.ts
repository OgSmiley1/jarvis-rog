import { describe, expect, it } from 'vitest';
import { askCloud, CloudBrainUnavailableError, type FetchLike } from '@/lib/online/cloudBrain';
import type { ByteReader } from '@/lib/online/sseStream';

const enc = (text: string) => new TextEncoder().encode(text);
const event = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const messages = [{ role: 'user' as const, content: 'hi' }];

function streamingFetch(chunks: string[], seen?: { url?: string; body?: Record<string, unknown>; headers?: Record<string, string> }): FetchLike {
  return async (url, init) => {
    if (seen) { seen.url = url; seen.body = JSON.parse(init.body); seen.headers = init.headers; }
    let i = 0;
    const reader: ByteReader = { read: async () => (i < chunks.length ? { done: false, value: enc(chunks[i++] as string) } : { done: true }) };
    return { ok: true, status: 200, text: async () => '', body: { getReader: () => reader } };
  };
}

describe('askCloud streaming', () => {
  it('delivers fragments as they arrive and flags the answer as streamed', async () => {
    const seen: { body?: Record<string, unknown> } = {};
    const parts: string[] = [];
    const answer = await askCloud({
      messages, mode: 'fast', keys: { groq: 'gsk_x' }, onDelta: (f) => parts.push(f),
      fetchImpl: streamingFetch([event('Good '), event('evening, '), event('Sir.'), 'data: [DONE]\n\n'], seen),
    });
    expect(parts.join('')).toBe('Good evening, Sir.');
    expect(parts.length).toBeGreaterThan(1);
    expect(answer.text).toBe('Good evening, Sir.');
    expect(answer.streamed).toBe(true);
    expect(seen.body?.stream).toBe(true);
  });

  it('never speaks reasoning, even when the tags are split across fragments', async () => {
    const parts: string[] = [];
    const answer = await askCloud({
      messages, mode: 'fast', keys: { groq: 'gsk_x' }, onDelta: (f) => parts.push(f),
      fetchImpl: streamingFetch([event('<th'), event('ink>secret plan</thi'), event('nk>Hello, Sir.')]),
    });
    expect(parts.join('')).toBe('Hello, Sir.');
    expect(answer.text).toBe('Hello, Sir.');
  });

  it('keeps a cut-off reply instead of repeating it through the next provider', async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      let i = 0;
      const reader: ByteReader = {
        read: async () => {
          if (i === 0) { i += 1; return { done: false, value: enc(event('Half an ans')) }; }
          throw new Error('connection reset');
        },
      };
      return { ok: true, status: 200, text: async () => '', body: { getReader: () => reader } };
    };
    const parts: string[] = [];
    const answer = await askCloud({ messages, mode: 'fast', keys: { groq: 'gsk_x', cerebras: 'csk-y' }, onDelta: (f) => parts.push(f), fetchImpl });
    expect(answer.text).toBe('Half an ans');
    expect(calls).toBe(1);
  });

  it('without onDelta it behaves exactly as before: one whole reply', async () => {
    const fetchImpl: FetchLike = async (_url, init) => {
      expect(JSON.parse(init.body).stream).toBe(false);
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: 'Whole reply.' } }] }) };
    };
    const answer = await askCloud({ messages, mode: 'fast', keys: { groq: 'gsk_x' }, fetchImpl });
    expect(answer.text).toBe('Whole reply.');
    expect(answer.streamed).toBe(false);
  });
});

describe('askCloud home brain', () => {
  const home = { endpoint: 'http://100.101.102.103:11434/v1/chat/completions', model: 'qwen3:8b' };

  it('is tried first, needs no key, and sends no Authorization header', async () => {
    const seen: { url?: string; headers?: Record<string, string>; body?: Record<string, unknown> } = {};
    const answer = await askCloud({
      messages, mode: 'fast', keys: { groq: 'gsk_x' }, home,
      fetchImpl: async (url, init) => {
        seen.url = url; seen.headers = init.headers; seen.body = JSON.parse(init.body);
        return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: 'At home.' } }] }) };
      },
    });
    expect(answer.provider).toBe('home');
    expect(seen.url).toBe(home.endpoint);
    expect(seen.headers && 'Authorization' in seen.headers).toBe(false);
    expect(seen.body?.model).toBe('qwen3:8b');
  });

  it('falls through to the free cloud when the computer is off', async () => {
    const urls: string[] = [];
    const answer = await askCloud({
      messages, mode: 'fast', keys: { groq: 'gsk_x' }, home,
      fetchImpl: async (url) => {
        urls.push(url);
        if (url === home.endpoint) throw new Error('Network request failed');
        return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: 'From the cloud.' } }] }) };
      },
    });
    expect(urls[0]).toBe(home.endpoint);
    expect(answer.provider).toBe('groq');
    expect(answer.attempts[0]).toMatchObject({ provider: 'home', ok: false });
  });

  it('Local only refuses the home computer too: nothing leaves the phone', async () => {
    let called = false;
    await expect(
      askCloud({ messages, mode: 'fast', keys: {}, home, localOnly: true, fetchImpl: async () => { called = true; return { ok: true, status: 200, text: async () => '' }; } }),
    ).rejects.toBeInstanceOf(CloudBrainUnavailableError);
    expect(called).toBe(false);
  });
});
