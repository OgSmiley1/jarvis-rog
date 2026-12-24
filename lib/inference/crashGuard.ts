import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Stops the phone's own brain from crash-looping the app.
 *
 * A fault inside native inference kills the whole process: no JavaScript error
 * handler can catch it. So a note is saved before each risky step and removed
 * after it. If Android says the last run crashed AND the note is still there,
 * the brain was running when it died, and the next launch steps down:
 *
 *   0 normal → 1 safe (small, plain CPU settings) → 2 not loaded by itself
 *
 * The note alone is never enough: swiping the app away mid-answer also leaves
 * it behind. A new app version starts again from 0.
 */
export type GuardLevel = 0 | 1 | 2;
export type RiskyStage = 'brain-load' | 'brain-answer';

export interface GuardState {
  level: GuardLevel;
  appVersion: string;
  stage?: RiskyStage;
}

export interface GuardStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

const KEY = 'jarvis.crashGuard.v1';

export function parseGuard(raw: string | null, appVersion: string): GuardState {
  try {
    const saved = JSON.parse(raw ?? '') as Partial<GuardState>;
    if (saved.appVersion === appVersion && (saved.level === 0 || saved.level === 1 || saved.level === 2)) {
      return { level: saved.level, appVersion, stage: saved.stage };
    }
  } catch {
    // First run, or an unreadable note: start normal.
  }
  return { level: 0, appVersion };
}

export function nextGuard(saved: GuardState, lastRunCrashed: boolean): GuardState {
  const level = lastRunCrashed && saved.stage ? (Math.min(2, saved.level + 1) as GuardLevel) : saved.level;
  return { level, appVersion: saved.appVersion };
}

let current: GuardState = { level: 0, appVersion: '' };
let store: GuardStore = AsyncStorage;

export async function startGuard(appVersion: string, lastRunCrashed: boolean, using: GuardStore = AsyncStorage): Promise<GuardState> {
  store = using;
  current = nextGuard(parseGuard(await store.getItem(KEY).catch(() => null), appVersion), lastRunCrashed);
  await save();
  return current;
}

export function guardLevel(): GuardLevel {
  return current.level;
}

/** Runs a native step with the note in place for exactly as long as it runs. */
export async function guarded<T>(stage: RiskyStage, run: () => Promise<T>): Promise<T> {
  current = { ...current, stage };
  await save();
  try {
    return await run();
  } finally {
    current = { level: current.level, appVersion: current.appVersion };
    await save();
  }
}

async function save(): Promise<void> {
  // Losing the note only loses protection; it must never block an answer.
  await store.setItem(KEY, JSON.stringify(current)).catch(() => undefined);
}
