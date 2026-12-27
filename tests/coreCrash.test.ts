import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: async () => null, setItem: async () => undefined } }));
vi.mock('@/lib/device/phone', () => ({ lastExit: () => null }));

import { readoutFor } from '@/lib/core/CorePresets';
import { glyphsOnCircle } from '@/lib/core/circleText';
import { startFaceGuard } from '@/lib/core/faceGuard';
import { buildCrashReport } from '@/lib/device/crashReport';

/** The owner's own report from the ROG Phone 8 Pro, 27 December 2026. */
const REAL_STACK = `com.facebook.jni.CppException: Exception in HostFunction: Could not calculate distance when resolving text path
    at play (native)
    at pnpm_ContainerNativeTs1 (:1:187)
    at mapperRun (:1:1060)`;

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sources(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);

describe('the Core crash on every command', () => {
  it('the readouts really are the text that breaks <TextPath>: more bytes than letters', () => {
    const text = readoutFor('thinking');
    expect(Buffer.byteLength(text)).toBeGreaterThan([...text].length);
  });

  it('nothing in the app uses <TextPath>', () => {
    const users = ['app', 'components', 'hooks', 'lib'].flatMap(sources).filter((file) => /<TextPath\b(?!>)/.test(readFileSync(file, 'utf8')));
    expect(users).toEqual([]);
  });

  it('places one finite transform per glyph, on the circle, and stops before overlapping', () => {
    const placed = glyphsOnCircle(Array.from({ length: 500 }, (_, i) => i), Array<number>(500).fill(10), 200, 100);
    expect(placed).toHaveLength(Math.floor((2 * Math.PI * 100) / 10));
    for (const p of placed) {
      expect(Math.hypot(p.scos, p.ssin)).toBeCloseTo(1);
      expect(Math.hypot(p.tx + 5 * p.scos - 200, p.ty + 5 * p.ssin - 200)).toBeCloseTo(100);
    }
  });

  it('never passes on a missing or garbage width', () => {
    expect(glyphsOnCircle([1, 2, 3], [10, NaN, 10], 50, 40)).toHaveLength(1);
    expect(glyphsOnCircle([1, 2, 3], [10], 50, 40)).toHaveLength(1);
    expect(glyphsOnCircle([1], [10], 50, 0)).toEqual([]);
  });

  it('blames the Core for this crash, not the brain', () => {
    const report = buildCrashReport({ at: 1, reason: 'CRASH', status: 0, description: 'crash', pssKb: 0, stack: REAL_STACK }, 'v1');
    expect(report).toMatchObject({ faceSuspect: true, brainSuspect: false, summary: 'The animated Core crashed while drawing.' });
  });

  it('switches to the plain Core after a drawing crash, until the next version', async () => {
    const saved = new Map<string, string>();
    const store = { getItem: async (key: string) => saved.get(key) ?? null, setItem: async (key: string, value: string) => void saved.set(key, value) };
    expect(await startFaceGuard('v1', true, store)).toBe(false); // left over from the version before
    expect(await startFaceGuard('v1', true, store)).toBe(true);
    expect(await startFaceGuard('v1', false, store)).toBe(true);
    expect(await startFaceGuard('v2', false, store)).toBe(false);
  });
});
