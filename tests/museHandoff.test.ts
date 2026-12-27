import { describe, expect, it } from 'vitest';
import { findMuse, museAnswerSpeech } from '@/lib/device/museHandoff';
import { routeDeterministicTool } from '@/lib/tools/deterministicRouter';

const route = (text: string) => {
  const call = routeDeterministicTool(text)?.call;
  return call ? [call.tool, call.arguments.question] : null;
};

describe('Muse through the installed app', () => {
  it.each([
    ['Jarvis, ask Muse to plan my trip to Tokyo', 'plan my trip to Tokyo'],
    ['ask Meta AI what time it is', 'what time it is'],
    ['ask muse about watches', 'watches'],
    ['جارفيس اسأل ميوز عن الساعات', 'الساعات'],
  ])('%s', (text, question) => {
    expect(route(text)).toEqual(['muse.ask', question]);
  });

  it.each(['read Muse', "read Muse's answer", 'what did Muse say?', 'اقرأ رد ميوز', 'شو قال ميوز'])('%s reads the copied answer', (text) => {
    expect(route(text)?.[0]).toBe('muse.read');
  });

  it('leaves other commands alone', () => {
    expect(route('open muse')?.[0]).toBe('phone.open_app');
    expect(route('read my messages')?.[0]).toBe('phone.read_messages');
    expect(route('ask museum opening hours')?.[0]).not.toBe('muse.ask');
  });

  it('finds the Meta app and never a lookalike', () => {
    const score = { label: 'MuseScore', package: 'com.musescore.playerlite' };
    const other = { label: 'Muse', package: 'com.example.meditation' };
    const meta = { label: 'Meta AI', package: 'com.facebook.example' };
    expect(findMuse([score, other, meta])).toBe(meta);
    expect(findMuse([score])).toBeNull();
  });

  it('never reads the question back as if it were the answer', () => {
    expect(museAnswerSpeech('plan it', 'plan it', 'en')).toContain('Copy Muse');
    expect(museAnswerSpeech(null, null, 'en')).toContain('Copy Muse');
    expect(museAnswerSpeech('Go in April.', 'plan it', 'en')).toBe('Go in April.');
  });
});
