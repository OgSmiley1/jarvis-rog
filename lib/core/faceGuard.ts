import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * If the animated Core itself crashed the app, this version draws the plain
 * Core from then on. React's error boundary cannot help there: the fault is
 * thrown on the UI thread, outside React. A new app version tries again.
 */
export interface FaceGuardStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

const KEY = 'jarvis.faceGuard.v1';

/** True when the plain Core must be used. */
export async function startFaceGuard(appVersion: string, faceCrashed: boolean, store: FaceGuardStore = AsyncStorage): Promise<boolean> {
  let saved: { appVersion?: string; plain?: boolean } = {};
  try {
    saved = (JSON.parse((await store.getItem(KEY)) ?? '{}') ?? {}) as typeof saved;
  } catch {
    // Unreadable note: treated as a first run.
  }
  // A crash found on a version's first run belongs to the version before it.
  const plain = saved.appVersion === appVersion && (saved.plain === true || faceCrashed);
  await store.setItem(KEY, JSON.stringify({ appVersion, plain })).catch(() => undefined);
  return plain;
}
