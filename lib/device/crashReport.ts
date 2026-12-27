import AsyncStorage from '@react-native-async-storage/async-storage';
import { lastExit, type ProcessExit } from '@/lib/device/phone';

/** Why Android says JARVIS closed last time, in words the owner can read. */
export interface CrashReport {
  at: number;
  summary: string;
  /** False when the evidence points somewhere other than the on-phone brain. */
  brainSuspect: boolean;
  /** The animated Core's drawing engine threw. */
  faceSuspect: boolean;
  /** Full text for sharing: Android's reason plus the stack trace. */
  text: string;
}

const SEEN_KEY = 'jarvis.lastCrashSeen.v1';
const CRASHES = new Set(['CRASH', 'CRASH_NATIVE', 'ANR', 'LOW_MEMORY', 'INITIALIZATION_FAILURE', 'EXCESSIVE_RESOURCE_USAGE']);

const FACE = /ContainerNative|rnskia|RNSkia|text path/i;

export function isCrash(exit: ProcessExit | null): exit is ProcessExit {
  return exit !== null && CRASHES.has(exit.reason);
}

export function summarizeExit(exit: ProcessExit): string {
  const detail = `${exit.stack}\n${exit.description}`;
  if (exit.reason === 'LOW_MEMORY') return 'Android closed JARVIS because the phone ran out of memory.';
  if (exit.reason === 'ANR') return 'JARVIS froze and Android closed it.';
  if (FACE.test(detail)) return 'The animated Core crashed while drawing.';
  if (/ForegroundService/.test(detail)) return 'The microphone service was refused by Android.';
  if (/rnllama|ggml|llama_/.test(detail)) return 'The on-phone brain crashed.';
  if (/audioapi|oboe/i.test(detail)) return 'The audio engine crashed.';
  if (/executorch/i.test(detail)) return 'The on-phone speech engine crashed.';
  return exit.reason === 'CRASH_NATIVE' ? 'A native part of JARVIS crashed.' : 'JARVIS crashed.';
}

export function buildCrashReport(exit: ProcessExit, appVersion: string): CrashReport {
  const summary = summarizeExit(exit);
  const faceSuspect = FACE.test(`${exit.stack}\n${exit.description}`);
  const elsewhere = faceSuspect || exit.reason === 'CRASH' || /ForegroundService|audioapi|oboe|executorch/i.test(`${exit.stack}\n${exit.description}`);
  const brainSuspect = /rnllama|ggml|llama_/.test(exit.stack) || !elsewhere;
  const text = [
    `JARVIS ${appVersion} · ${new Date(exit.at).toISOString()}`,
    summary,
    `reason: ${exit.reason} (status ${exit.status})`,
    `memory: ${Math.round(exit.pssKb / 1024)} MB`,
    exit.description,
    exit.stack,
  ].filter(Boolean).join('\n');
  return { at: exit.at, summary, brainSuspect, faceSuspect, text };
}

/** The last run's crash, once: null when it ended normally or was already reported. */
export async function readLastCrash(appVersion: string): Promise<CrashReport | null> {
  const exit = lastExit();
  if (!isCrash(exit)) return null;
  const seen = await AsyncStorage.getItem(SEEN_KEY).catch(() => null);
  if (seen === String(exit.at)) return null;
  await AsyncStorage.setItem(SEEN_KEY, String(exit.at)).catch(() => undefined);
  return buildCrashReport(exit, appVersion);
}
