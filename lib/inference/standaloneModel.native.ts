import { initLlama, loadLlamaModelInfo } from 'llama.rn';
import { INTELLIGENCE_MODES } from './intelligenceModes';
import { requireNonBlankCompletion } from './inferenceResponse';
import { createThinkFilter, stripThinking } from '@/lib/voice/stripThinking';
import { planRuntime, type DevicePowerState, type RuntimePlan } from './thermalPlan';
import { guardLevel, guarded } from './crashGuard';
import type { ModelRuntimeState, RunCompletionInput, RuntimeMetrics } from './types';

let context: Awaited<ReturnType<typeof initLlama>> | null = null;
let state: ModelRuntimeState = { status: 'unloaded' };
let activePlan: RuntimePlan | null = null;

export interface LoadModelOptions {
  contextSize?: number;
  batchSize?: number;
  threads?: number;
  gpuLayers?: number;
  useMlock?: boolean;
  /**
   * Observed device thermal/power state. When supplied, the runtime is sized
   * for the hardware's current headroom instead of fixed defaults. Explicit
   * options above still win, so the owner can always override the plan.
   */
  device?: DevicePowerState;
}

/**
 * The runtime plan the loaded context was actually built with, or null when no
 * model is loaded. Diagnostics must read this rather than recomputing a plan,
 * so the UI reports what is running and not what would be chosen now.
 */
export function getActiveRuntimePlan(): RuntimePlan | null {
  return activePlan ? { ...activePlan } : null;
}

export function getModelRuntimeState(): ModelRuntimeState {
  return { ...state };
}

export async function validateGguf(path: string): Promise<unknown> {
  return loadLlamaModelInfo(path);
}

export async function loadLocalModel(
  modelPath: string,
  modelName: string,
  options: LoadModelOptions = {},
): Promise<ModelRuntimeState> {
  state = { status: 'loading', modelPath, modelName };
  try {
    if (context) {
      await context.release();
      context = null;
    }

    await validateGguf(modelPath);

    // Size the runtime for the hardware's current headroom. With no device
    // readings this yields the previous fixed defaults, so behaviour is
    // unchanged until a real thermal signal arrives.
    const plan = planRuntime(options.device ?? {});
    const appliedPlan: RuntimePlan = {
      ...plan,
      contextSize: options.contextSize ?? plan.contextSize,
      batchSize: options.batchSize ?? plan.batchSize,
      threads: options.threads ?? plan.threads,
      gpuLayers: options.gpuLayers ?? plan.gpuLayers,
      reason:
        options.contextSize !== undefined ||
        options.batchSize !== undefined ||
        options.threads !== undefined ||
        options.gpuLayers !== undefined
          ? `${plan.reason}; explicit runtime overrides applied`
          : plan.reason,
    };
    // After a crash inside the brain: the smallest, plainest settings.
    const safe = guardLevel() > 0;
    if (safe) {
      appliedPlan.contextSize = Math.min(appliedPlan.contextSize, 2048);
      appliedPlan.batchSize = Math.min(appliedPlan.batchSize, 128);
      appliedPlan.threads = Math.min(appliedPlan.threads, 4);
      appliedPlan.gpuLayers = 0;
      appliedPlan.reason += '; safe mode after a crash';
    }
    context = await guarded('brain-load', () => initLlama({
      model: modelPath,
      n_ctx: appliedPlan.contextSize,
      n_batch: appliedPlan.batchSize,
      n_threads: appliedPlan.threads,
      n_gpu_layers: appliedPlan.gpuLayers,
      // Zero layers alone still opens the GPU and DSP drivers; this keeps a
      // CPU brain entirely on the CPU.
      no_gpu_devices: appliedPlan.gpuLayers === 0,
      ...(safe ? { no_extra_bufts: true } : {}),
      use_mmap: true,
      use_mlock: options.useMlock ?? false,
    }));
    activePlan = appliedPlan;

    state = {
      status: 'ready',
      modelPath,
      modelName,
      gpu: context.gpu,
      reasonNoGPU: context.reasonNoGPU || undefined,
      devices: context.devices,
    };
    return getModelRuntimeState();
  } catch (error) {
    activePlan = null;
    state = {
      status: 'error',
      modelPath,
      modelName,
      error: error instanceof Error ? error.message : String(error),
    };
    throw error;
  }
}

export async function unloadLocalModel(): Promise<void> {
  if (context) await context.release();
  context = null;
  activePlan = null;
  state = { status: 'unloaded' };
}

export async function stopGeneration(): Promise<void> {
  if (context) await context.stopCompletion();
}

export async function runCompletion(input: RunCompletionInput): Promise<{ text: string; metrics: RuntimeMetrics }> {
  if (!context) throw new Error('MODEL_NOT_LOADED');

  const activeContext = context;
  const assertActive = () => {
    if (input.signal?.aborted) throw new Error('TURN_CANCELLED');
    if (input.deadlineAt !== undefined && Date.now() >= input.deadlineAt) throw new Error('TURN_DEADLINE');
  };
  assertActive();
  const onAbort = () => { void activeContext.stopCompletion().catch(() => undefined); };
  input.signal?.addEventListener('abort', onAbort, { once: true });
  const deadlineTimer = input.deadlineAt === undefined ? undefined : setTimeout(onAbort, Math.max(0, input.deadlineAt - Date.now()));
  try {
    const mode = INTELLIGENCE_MODES[input.mode];
    // Reasoning never reaches the screen or the voice: the chat template is told
    // not to think, and anything that still arrives inside <think> is dropped
    // from the stream here, before any caller sees a token.
    const thinkFilter = createThinkFilter();
    const startedAt = performance.now();
    let firstTokenAt: number | undefined;
    let streamedTokens = 0;

    const result = await guarded('brain-answer', () => {
      // The turn may have been cancelled while the note was being saved.
      assertActive();
      return activeContext.completion(
      {
        messages: input.messages,
        n_predict: Math.max(1, Math.min(mode.maxTokens, input.maxTokens ?? mode.maxTokens)),
        temperature: mode.temperature,
        top_p: mode.topP,
        top_k: mode.topK,
        stop: ['</s>', '<|end|>', '<|eot_id|>', '<|end_of_text|>', '<|im_end|>', '<|endoftext|>'],
        enable_thinking: input.thinking ?? false,
        ...(input.grammar ? { grammar: input.grammar } : {}),
      },
      (data) => {
        if (input.signal?.aborted || (input.deadlineAt !== undefined && Date.now() >= input.deadlineAt)) return;
        const token = data.token ?? '';
        if (!token) return;
        streamedTokens += 1;
        const visible = thinkFilter.push(token);
        if (visible) {
          if (firstTokenAt === undefined) firstTokenAt = performance.now();
          input.onToken?.(visible);
        }
      },
    );
    });

    assertActive();
    const tail = thinkFilter.end();
    if (tail) input.onToken?.(tail);
    const endedAt = performance.now();
    const text = requireNonBlankCompletion(stripThinking(result.text));
    const nativeTimings = result.timings;
    const metrics: RuntimeMetrics = {
      totalMs: endedAt - startedAt,
      firstTokenMs: firstTokenAt === undefined ? undefined : firstTokenAt - startedAt,
      generatedTokens: streamedTokens || undefined,
      tokensPerSecond:
        typeof nativeTimings?.predicted_per_second === 'number'
          ? nativeTimings.predicted_per_second
          : streamedTokens > 0
            ? streamedTokens / ((endedAt - startedAt) / 1000)
            : undefined,
      nativeTimings,
    };

    return { text, metrics };
  } finally {
    input.signal?.removeEventListener('abort', onAbort);
    if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
  }
}
