import { describe, expect, it } from 'vitest';
import { actionLine, clipForScreen, detectProviderFromKey, formatFirstWord, openingGreeting } from '@/lib/hud/jarvisStrip';

describe('openingGreeting', () => {
  it('greets by the time of day', () => {
    expect(openingGreeting(8, 'en')).toBe('Good morning, Sir.');
    expect(openingGreeting(14, 'en')).toBe('Good afternoon, Sir.');
    expect(openingGreeting(19, 'en')).toBe('Good evening, Sir.');
    expect(openingGreeting(2, 'en')).toBe('Welcome back, Sir.');
  });
  it('greets in Arabic too', () => {
    expect(openingGreeting(8, 'ar')).toContain('صباح الخير');
    expect(openingGreeting(19, 'ar')).toContain('مساء الخير');
  });
});

describe('actionLine', () => {
  it('says opened for screens the owner finishes, never done', () => {
    expect(actionLine('device.open_map_search', 'opens-screen', 'en')).toBe('Opened map search');
    expect(actionLine('device.dial', 'opens-screen', 'en')).toBe('Opened dial');
  });
  it('reads and acts have their own wording', () => {
    expect(actionLine('live.get_weather', 'reads', 'en')).toBe('Checked weather');
    expect(actionLine('device.set_torch', 'acts', 'en')).toBe('Done: torch');
  });
});

describe('clipForScreen', () => {
  it('leaves short text alone and keeps the tail of long text', () => {
    expect(clipForScreen('Hello   there')).toBe('Hello there');
    const long = `${'word '.repeat(100)}final sentence here`;
    const clipped = clipForScreen(long, 60);
    expect(clipped.startsWith('…')).toBe(true);
    expect(clipped.endsWith('final sentence here')).toBe(true);
    expect(clipped.length).toBeLessThanOrEqual(62);
  });
});

describe('detectProviderFromKey', () => {
  it('recognises each free provider by prefix', () => {
    expect(detectProviderFromKey(`gsk_${'a'.repeat(40)}`)).toBe('groq');
    expect(detectProviderFromKey(`csk-${'b'.repeat(40)}`)).toBe('cerebras');
    expect(detectProviderFromKey(`AIza${'c'.repeat(35)}`)).toBe('gemini');
  });
  it('refuses anything it does not recognise', () => {
    expect(detectProviderFromKey('')).toBeNull();
    expect(detectProviderFromKey('sk-not-a-free-provider-key-1234567890')).toBeNull();
    expect(detectProviderFromKey('gsk_short')).toBeNull();
  });
});

describe('formatFirstWord', () => {
  it('shows the first-word time in seconds', () => {
    expect(formatFirstWord(1140, 'en')).toBe('1.1 s to first word');
    expect(formatFirstWord(-5, 'en')).toBe('0.0 s to first word');
    expect(formatFirstWord(900, 'ar')).toContain('0.9');
  });
});
