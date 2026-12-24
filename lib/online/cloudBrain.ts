import { createThinkFilter, stripThinking } from '@/lib/voice/stripThinking';
import { readChatStream, type ByteReader } from '@/lib/online/sseStream';
import { INTELLIGENCE_MODES } from '@/lib/inference/intelligenceModes';
import type { CompletionMessage, IntelligenceMode, RuntimeMetrics } from '@/lib/inference/types';

/**
 * The cloud brain: a fallback that answers when the local model is not loaded.
 *
 * Observed on the owner's ROG (Build e6e0246): speech recognition READY, the
 * orb LISTENING, and `Model: Not selected`. Every question died at
 * `runCompletion`, which throws MODEL_NOT_LOADED. The local brain is a 2.5 GB
 * download; until it is on the phone, JARVIS had nothing to answer with.
 *
 * Three providers with free tiers and OpenAI-compatible chat endpoints, tried
 * in order until one answers. Deliberate choices:
 *
 * - **Opt-in and local-first.** This only runs when the owner turns it on AND
 *   the local model is not ready. A loaded local brain always answers first,
 *   and nothing is sent anywhere unless the owner enabled this.
 * - **The owner's own keys.** Each provider's free key is created by the
 *   owner and kept in the Android keystore via expo-secure-store. No key is
 *   ever in the repository or the APK.
 * - **Not streamed.** React Native's fetch does not expose a readable response
 *   body, and these providers answer a short spoken reply in well under a
 *   second, so the whole reply is fetched and then handed to the same sentence
 *   segmenter the local path uses. Nothing pretends to stream.
 * - **Every attempt is reported.** When all providers fail, the error names
 *   each one and why, so "the cloud is down" is never the whole explanation.
 *
 * Pure: `fetch` is injected, so the whole failover is tested off-device.
 */

import { checkProvider, recordPolicy } from '@/lib/net/providerPolicy';

export type CloudProviderId = 'cerebras' | 'groq' | 'gemini';

export interface CloudProvider {
  id: CloudProviderId;
  name: string;
  endpoint: string;
  /**
   * Model identifiers change as providers retire them. These are defaults the
   * owner can override in Settings; a retired model surfaces as a named
   * "model not found" error rather than a silent failure.
   */
  defaultModel: string;
  /**
   * Tried next on the same key when a model is retired (400/404) or its own
   * free allowance is used up (429; free limits are counted per model).
   */
  fallbackModels: readonly string[];
  /** Where the owner creates the free key. All three free tiers need no card. */
  keyUrl: string;
  /** True when the free tier may use prompts for training: skipped unless the owner allows it. */
  trainsOnPrompts: boolean;
}

export const CLOUD_PROVIDERS: readonly CloudProvider[] = [
  {
    id: 'groq',
    name: 'Groq',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    // Llama 3.3 70B was shut down on Groq's free tier on 16 August 2026.
    defaultModel: 'openai/gpt-oss-120b',
    fallbackModels: ['openai/gpt-oss-20b'],
    keyUrl: 'https://console.groq.com/keys',
    trainsOnPrompts: false,
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    endpoint: 'https://api.cerebras.ai/v1/chat/completions',
    // Cerebras retired Llama 3.3 70B too and names GPT OSS 120B as its successor.
    defaultModel: 'gpt-oss-120b',
    fallbackModels: [],
    keyUrl: 'https://cloud.cerebras.ai/',
    trainsOnPrompts: false,
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    // Google's moving alias, so a retired version number cannot break it.
    defaultModel: 'gemini-flash-latest',
    fallbackModels: ['gemini-3.5-flash'],
    keyUrl: 'https://aistudio.google.com/apikey',
    // Google's free tier may use prompts to improve its products.
    trainsOnPrompts: true,
  },
] as const;

export type CloudKeys = Partial<Record<CloudProviderId, string>>;
export type CloudModels = Partial<Record<CloudProviderId, string>>;

/** A cloud provider, or the owner's own computer reached over Tailscale or the home network. */
export type CloudTargetId = CloudProviderId | 'home';

export interface CloudAttempt {
  provider: CloudTargetId;
  model: string;
  ok: boolean;
  ms: number;
  error?: string;
}

export interface CloudAnswer {
  text: string;
  provider: CloudTargetId;
  /** True when the words were already delivered through `onDelta` as they arrived. */
  streamed: boolean;
  model: string;
  attempts: CloudAttempt[];
  metrics: RuntimeMetrics;
}

export type FetchLike = (url: string, init: {
  method: string;
  headers: Record<string, string>;
  body: string;
  signal?: AbortSignal;
}) => Promise<{ ok: boolean; status: number; text: () => Promise<string>; body?: { getReader(): ByteReader } | null }>;

export class CloudBrainUnavailableError extends Error {
  readonly attempts: CloudAttempt[];

  constructor(attempts: CloudAttempt[]) {
    super(
      attempts.length === 0
        ? 'CLOUD_NO_KEYS'
        : `CLOUD_ALL_FAILED: ${[...new Set(attempts.map((attempt) => `${attempt.provider} (${attempt.error ?? 'failed'})`))].join('; ')}`,
    );
    this.name = 'CloudBrainUnavailableError';
    this.attempts = attempts;
  }
}

export function providerById(id: CloudProviderId): CloudProvider {
  const provider = CLOUD_PROVIDERS.find((candidate) => candidate.id === id);
  if (!provider) throw new Error(`Unknown cloud provider: ${id}`);
  return provider;
}

/** A name the owner recognises, for the status chip and the test result. */
export function targetName(id: CloudTargetId, arabic = false): string {
  if (id === 'home') return arabic ? 'حاسوبك المنزلي' : 'your home computer';
  return providerById(id).name;
}

/**
 * Providers that can actually be tried: in order, with a key, and — unless
 * the owner allowed it — only those whose free tier does not train on prompts.
 */
export function usableProviders(keys: CloudKeys, allowTraining = false): CloudProvider[] {
  return CLOUD_PROVIDERS.filter(
    (provider) => Boolean(keys[provider.id]?.trim()) && (allowTraining || !provider.trainsOnPrompts),
  );
}

export function buildChatBody(model: string, messages: CompletionMessage[], mode: IntelligenceMode, stream = false): Record<string, unknown> {
  const config = INTELLIGENCE_MODES[mode];
  // GPT OSS thinks before it answers and that thinking uses the same token
  // budget: think briefly, and leave room so the spoken answer is not cut off.
  const reasoning = /gpt-oss/.test(model);
  return {
    model,
    messages,
    max_tokens: config.maxTokens + (reasoning ? 768 : 0),
    ...(reasoning ? { reasoning_effort: 'low' } : {}),
    temperature: config.temperature,
    top_p: config.topP,
    stream,
  };
}

/**
 * The assistant text from an OpenAI-compatible response, or throws. An empty
 * reply is treated as a failure so the next provider is tried — speaking
 * silence is worse than a slightly slower answer.
 */
export function extractText(raw: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('malformed response');
  }

  const content = (parsed as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('empty reply');
  const visible = stripThinking(content);
  if (!visible) throw new Error('empty reply after reasoning filter');
  return visible;
}

/** A short, owner-readable reason for an HTTP failure. */
export function describeHttpFailure(status: number): string {
  if (status === 401 || status === 403) return 'key rejected';
  if (status === 404) return 'model not found — change it in Settings';
  if (status === 408) return 'timed out';
  if (status === 413) return 'request too large';
  if (status === 429) return 'rate limited';
  if (status >= 500) return `provider error ${status}`;
  return `HTTP ${status}`;
}

/** The owner's own computer: tried first when set (fast, private, free). */
export interface HomeBrainConfig {
  /** A full OpenAI-compatible chat URL, from parseHomeBrainUrl. */
  endpoint: string;
  model: string;
  key?: string;
}

interface CloudTarget {
  id: CloudTargetId;
  endpoint: string;
  model: string;
  key?: string;
}

export interface AskCloudInput {
  messages: CompletionMessage[];
  mode: IntelligenceMode;
  keys: CloudKeys;
  models?: CloudModels;
  fetchImpl: FetchLike;
  /** Per-provider budget. A voice assistant cannot wait long on one host. */
  timeoutMs?: number;
  /** Local only: refuse every provider (defence in depth behind cloudPlan). */
  localOnly?: boolean;
  /** Include providers whose free tier may train on prompts (Gemini). Default false. */
  allowTraining?: boolean;
  /** The owner's own computer. Tried before any cloud provider. */
  home?: HomeBrainConfig;
  /**
   * When set, the reply is streamed and each safe fragment (reasoning removed)
   * is passed here as it arrives, so speech can begin before the answer ends.
   */
  onDelta?: (fragment: string) => void;
  /** Cancellation and total deadline from the owning voice turn. */
  signal?: AbortSignal;
  deadlineAt?: number;
  now?: () => number;
}

function targetsFor(input: AskCloudInput): CloudTarget[] {
  const targets: CloudTarget[] = [];
  if (input.home) targets.push({ id: 'home', endpoint: input.home.endpoint, model: input.home.model.trim() || 'llama3.2', key: input.home.key?.trim() || undefined });
  for (const provider of usableProviders(input.keys, input.allowTraining)) {
    const chosen = input.models?.[provider.id]?.trim();
    // A model the owner saved long ago may be retired, so the defaults follow it.
    const models = new Set([chosen, provider.defaultModel, ...provider.fallbackModels].filter((model): model is string => Boolean(model)));
    for (const model of models) {
      targets.push({ id: provider.id, endpoint: provider.endpoint, model, key: input.keys[provider.id]!.trim() });
    }
  }
  return targets;
}

export async function askCloud(input: AskCloudInput): Promise<CloudAnswer> {
  const now = input.now ?? (() => Date.now());
  const timeoutMs = input.timeoutMs ?? 12_000;
  const attempts: CloudAttempt[] = [];
  const startedAt = now();

  const assertActive = () => {
    if (input.signal?.aborted) throw Object.assign(new Error('TURN_CANCELLED'), { name: 'AbortError' });
    if (input.deadlineAt !== undefined && now() >= input.deadlineAt) throw new Error('TURN_DEADLINE');
  };
  assertActive();

  // Providers whose problem is not the model: another model there won't help.
  const givenUp = new Set<CloudTargetId>();
  for (const target of targetsFor(input)) {
    assertActive();
    if (givenUp.has(target.id)) continue;
    // The zero-cost policy has the last word on every provider, every call.
    const decision = checkProvider(target.id, { strict: true, allowTraining: input.allowTraining, localOnly: input.localOnly });
    recordPolicy(target.id, decision.allowed);
    if (!decision.allowed) {
      givenUp.add(target.id);
      attempts.push({ provider: target.id, model: '', ok: false, error: decision.reason, ms: 0 });
      continue;
    }
    const { model } = target;
    const attemptStartedAt = now();
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rejectCancelled: (error: Error) => void = () => undefined;
    const cancelled = new Promise<never>((_, reject) => { rejectCancelled = reject; });
    const onAbort = () => {
      controller?.abort();
      rejectCancelled(Object.assign(new Error('TURN_CANCELLED'), { name: 'AbortError' }));
    };
    input.signal?.addEventListener('abort', onAbort, { once: true });
    let streamReader: ByteReader | undefined;
    let status = 0;

    try {
      assertActive();
      const remainingMs = input.deadlineAt === undefined ? timeoutMs : input.deadlineAt - now();
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller?.abort();
          const deadlineReached = input.deadlineAt !== undefined && remainingMs <= timeoutMs;
          reject(new Error(deadlineReached ? 'TURN_DEADLINE' : 'timed out'));
        }, Math.min(timeoutMs, remainingMs));
      });

      const response = await Promise.race([
        input.fetchImpl(target.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(target.key ? { Authorization: `Bearer ${target.key}` } : {}),
          },
          body: JSON.stringify(buildChatBody(model, input.messages, input.mode, Boolean(input.onDelta))),
          signal: controller?.signal,
        }),
        timeout,
        cancelled,
      ]);

      status = response.ok ? 200 : response.status;
      if (!response.ok) throw new Error(describeHttpFailure(response.status));

      let text: string;
      let streamed = false;
      const reader = input.onDelta ? response.body?.getReader?.() : undefined;
      if (reader && input.onDelta) {
        // Streamed: speak while the model is still writing. Reasoning is
        // filtered fragment by fragment, so none of it is ever spoken.
        streamReader = reader;
        const filter = createThinkFilter();
        let raw = '';
        let delivered = false;
        const emit = (safe: string) => {
          if (!safe) return;
          delivered = true;
          input.onDelta!(safe);
        };
        try {
          await Promise.race([readChatStream(reader, (fragment) => { raw += fragment; emit(filter.push(fragment)); }), timeout, cancelled]);
          emit(filter.end());
        } catch (error) {
          const stopped = error instanceof Error && (error.message === 'TURN_CANCELLED' || error.message === 'TURN_DEADLINE');
          // Words already spoken cannot be taken back, and a second provider
          // would repeat them: a cut-off reply is kept as the answer.
          if (stopped || !delivered) throw error;
        }
        text = stripThinking(raw);
        if (!text) throw new Error('empty reply');
        streamed = true;
      } else {
        text = extractText(await Promise.race([response.text(), timeout, cancelled]));
      }
      assertActive();
      const ms = now() - attemptStartedAt;
      attempts.push({ provider: target.id, model, ok: true, ms });

      return {
        text,
        provider: target.id,
        streamed,
        model,
        attempts,
        metrics: { totalMs: now() - startedAt },
      };
    } catch (error) {
      assertActive();
      if (error instanceof Error && error.message === 'TURN_DEADLINE') throw error;
      if (status !== 400 && status !== 404 && status !== 429) givenUp.add(target.id);
      attempts.push({
        provider: target.id,
        model,
        ok: false,
        ms: now() - attemptStartedAt,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      if (timer) clearTimeout(timer);
      input.signal?.removeEventListener('abort', onAbort);
      void streamReader?.cancel?.().catch(() => undefined);
    }
  }

  throw new CloudBrainUnavailableError(attempts);
}
