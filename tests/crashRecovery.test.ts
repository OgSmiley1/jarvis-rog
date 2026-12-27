import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const memory = vi.hoisted(() => new Map<string, string>());
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => memory.get(key) ?? null,
    setItem: async (key: string, value: string) => void memory.set(key, value),
  },
}));
import { guardLevel, guarded, startGuard } from '@/lib/inference/crashGuard';
import { buildCrashReport, isCrash } from '@/lib/device/crashReport';
import type { ProcessExit } from '@/lib/device/phone';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const exit = (over: Partial<ProcessExit>): ProcessExit => ({ at: 1, reason: 'CRASH_NATIVE', status: 11, description: '', pssKb: 2048, stack: '', ...over });

describe('the generated Android manifest', () => {
  let manifest: { $: Record<string, string> }[] = [];
  let services = '';
  beforeAll(() => {
    // The real merged result, after every plugin has had its say. Reading
    // app.config.ts alone missed a plugin that removed the microphone.
    const raw = execFileSync('npx', ['expo', 'config', '--type', 'introspect', '--json'], { encoding: 'utf8', maxBuffer: 32_000_000, stdio: ['ignore', 'pipe', 'ignore'] });
    const config = JSON.parse(raw.slice(raw.indexOf('{'))) as { _internal: { modResults: { android: { manifest: { manifest: Record<string, never> } } } } };
    const root = config._internal.modResults.android.manifest.manifest as unknown as { 'uses-permission': typeof manifest };
    manifest = root['uses-permission'];
    services = JSON.stringify(root);
  }, 60_000);

  it.each(['RECORD_AUDIO', 'CAMERA', 'FOREGROUND_SERVICE_MICROPHONE', 'FOREGROUND_SERVICE_MEDIA_PLAYBACK'])('asks for %s and nothing removes it', (name) => {
    const entries = manifest.filter((entry) => entry.$['android:name'] === `android.permission.${name}`);
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) expect(entry.$['tools:node']).not.toBe('remove');
  });

  it('declares both service types the audio patch can start', () => {
    expect(services).toContain('microphone|mediaPlayback');
  });
});

describe('playing sound cannot kill the app', () => {
  const dir = 'node_modules/react-native-audio-api/android/src/main/java/com/swmansion/audioapi/system';

  it('starts the microphone service only for a permitted recorder', () => {
    const manager = read(`${dir}/MediaSessionManager.kt`);
    expect(manager).toContain('nativeAudioRecorders.isNotEmpty() && checkRecordingPermissions() == "Granted"');
    expect(manager).not.toContain('nativeAudioPlayers.isNotEmpty() || nativeAudioRecorders.isNotEmpty()');
  });

  it('still becomes a foreground service when the microphone type is refused', () => {
    expect(read(`${dir}/MediaNotificationManager.kt`)).toMatch(/catch \(refused: SecurityException\)[\s\S]{0,300}TYPE_MEDIA_PLAYBACK/);
  });
});

describe('crash guard', () => {
  /** A run that dies inside the brain: the note is written, never cleared. */
  const dieDuring = () => {
    void guarded('brain-answer', () => new Promise<never>(() => undefined));
    return vi.waitFor(() => expect(memory.get('jarvis.crashGuard.v1')).toContain('brain-answer'));
  };

  it('steps down one level per brain crash, and a new version starts fresh', async () => {
    memory.clear();
    await startGuard('v1', false);
    await dieDuring();
    expect((await startGuard('v1', true)).level).toBe(1);
    await dieDuring();
    expect((await startGuard('v1', true)).level).toBe(2);
    expect((await startGuard('v1', false)).level).toBe(2);
    expect((await startGuard('v2', false)).level).toBe(0);
  });

  it('does not blame the brain for a normal close, or for a crash while it was idle', async () => {
    memory.clear();
    await startGuard('v1', false);
    await dieDuring();
    expect((await startGuard('v1', false)).level).toBe(0);
    await guarded('brain-answer', async () => 'ok');
    expect((await startGuard('v1', true)).level).toBe(0);
  });

  it('clears the note when the answer fails normally', async () => {
    memory.clear();
    await startGuard('v1', false);
    await expect(guarded('brain-answer', async () => { throw new Error('Context is busy'); })).rejects.toThrow('busy');
    expect(memory.get('jarvis.crashGuard.v1')).not.toContain('brain-answer');
    expect(guardLevel()).toBe(0);
  });
});

describe('crash report', () => {
  it('tells a crash from the owner closing the app', () => {
    expect(isCrash(exit({ reason: 'USER_REQUESTED' }))).toBe(false);
    expect(isCrash(exit({ reason: 'PERMISSION_CHANGE' }))).toBe(false);
    expect(isCrash(null)).toBe(false);
    expect(isCrash(exit({}))).toBe(true);
  });

  it('names the part that failed and only blames the brain on evidence', () => {
    const brain = buildCrashReport(exit({ stack: 'librnllama_v8_2.so\nggml_abort' }), 'v1');
    expect(brain).toMatchObject({ brainSuspect: true, summary: 'The on-phone brain crashed.' });
    const service = buildCrashReport(exit({ reason: 'CRASH', stack: 'ForegroundServiceDidNotStartInTimeException' }), 'v1');
    expect(service).toMatchObject({ brainSuspect: false, summary: 'The microphone service was refused by Android.' });
    expect(service.text).toContain('ForegroundServiceDidNotStartInTimeException');
  });
});

describe('settings and keys survive', () => {
  const context = read('context/JarvisContext.tsx');

  it('builds every change on the newest settings, never on an old copy', () => {
    expect(context).toContain('{ ...settingsRef.current, ...patch }');
    expect(context).not.toMatch(/\{ \.\.\.settings, /);
  });

  it('puts a saved key to use wherever it was saved', () => {
    expect(context).toMatch(/await setCloudKey\(id, key\);[\s\S]{0,400}cloudFallbackEnabled: true, cloudFirst: true/);
  });
});
