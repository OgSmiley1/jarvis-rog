import { describe, expect, it } from 'vitest';
import { createSseParser, createUtf8Decoder, deltaFromSseData, readChatStream, type ByteReader } from '@/lib/online/sseStream';

const bytes = (text: string) => new TextEncoder().encode(text);
const readerOf = (chunks: Uint8Array[]): ByteReader => {
  let i = 0;
  return { read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true }) };
};
const event = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

describe('createUtf8Decoder', () => {
  it('decodes plain text, Arabic and emoji', () => {
    const decoder = createUtf8Decoder();
    expect(decoder.decode(bytes('Good evening, Sir'))).toBe('Good evening, Sir');
    expect(createUtf8Decoder().decode(bytes('مساء الخير'))).toBe('مساء الخير');
    expect(createUtf8Decoder().decode(bytes('hi 👋'))).toBe('hi 👋');
  });
  it('holds a character split across two chunks instead of mangling it', () => {
    const all = bytes('سيدي 👋 ok');
    for (let cut = 1; cut < all.length; cut += 1) {
      const decoder = createUtf8Decoder();
      expect(decoder.decode(all.slice(0, cut)) + decoder.decode(all.slice(cut))).toBe('سيدي 👋 ok');
    }
  });
});

describe('SSE parsing', () => {
  it('finds events even when they arrive in odd pieces', () => {
    const parser = createSseParser();
    const text = `${event('Hel')}${event('lo')}data: [DONE]\n\n`;
    const out: string[] = [];
    for (let i = 0; i < text.length; i += 7) out.push(...parser.push(text.slice(i, i + 7)));
    expect(out.map(deltaFromSseData).join('')).toBe('Hello');
  });
  it('ignores [DONE], comments and junk', () => {
    expect(deltaFromSseData('[DONE]')).toBe('');
    expect(deltaFromSseData('not json')).toBe('');
    expect(deltaFromSseData(JSON.stringify({ choices: [{ delta: { role: 'assistant' } }] }))).toBe('');
  });
});

describe('readChatStream', () => {
  it('streams every fragment and returns the full reply', async () => {
    const raw = bytes(`${event('Good ')}${event('evening, ')}${event('سيدي')}data: [DONE]\n\n`);
    const chunks = [raw.slice(0, 40), raw.slice(40, 95), raw.slice(95)];
    const seen: string[] = [];
    const full = await readChatStream(readerOf(chunks), (fragment) => seen.push(fragment));
    expect(full).toBe('Good evening, سيدي');
    expect(seen).toEqual(['Good ', 'evening, ', 'سيدي']);
  });
});
