/**
 * Reading a streamed chat reply (server-sent events) so JARVIS can start
 * speaking while the model is still writing. Pure: the byte reader is
 * injected, so the whole thing is tested without a network.
 *
 * Hermes has no guaranteed TextDecoder, so UTF-8 is decoded here, carrying a
 * half-received character over to the next chunk (Arabic is two bytes a letter).
 */

export interface ByteReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel?(reason?: unknown): Promise<void>;
}

/** Incremental UTF-8: a character split across two chunks is held, not mangled. */
export function createUtf8Decoder() {
  let pending: number[] = [];
  return {
    decode(chunk: Uint8Array): string {
      const bytes = pending.length ? [...pending, ...chunk] : Array.from(chunk);
      pending = [];
      // How many trailing bytes belong to a character that has not fully arrived.
      let hold = 0;
      for (let back = 1; back <= Math.min(3, bytes.length); back += 1) {
        const byte = bytes[bytes.length - back] ?? 0;
        if ((byte & 0xc0) === 0x80) continue; // continuation byte: keep looking back
        const need = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
        if (need > back) hold = back;
        break;
      }
      if (hold) pending = bytes.splice(bytes.length - hold, hold);
      let out = '';
      const at = (index: number) => bytes[index] ?? 0;
      for (let i = 0; i < bytes.length; ) {
        const b = at(i);
        if (b < 0x80) { out += String.fromCharCode(b); i += 1; }
        else if (b >= 0xf0 && i + 3 < bytes.length) {
          const cp = ((b & 0x07) << 18) | ((at(i + 1) & 0x3f) << 12) | ((at(i + 2) & 0x3f) << 6) | (at(i + 3) & 0x3f);
          out += String.fromCodePoint(cp); i += 4;
        } else if (b >= 0xe0) {
          out += String.fromCharCode(((b & 0x0f) << 12) | ((at(i + 1) & 0x3f) << 6) | (at(i + 2) & 0x3f)); i += 3;
        } else if (b >= 0xc0) {
          out += String.fromCharCode(((b & 0x1f) << 6) | (at(i + 1) & 0x3f)); i += 2;
        } else { out += '\ufffd'; i += 1; }
      }
      return out;
    },
  };
}

/** Splits an SSE stream into its `data:` payloads, across arbitrary chunk edges. */
export function createSseParser() {
  let buffer = '';
  return {
    push(text: string): string[] {
      buffer += text.replace(/\r\n/g, '\n');
      const events = buffer.split('\n\n');
      buffer = events.pop() ?? '';
      const payloads: string[] = [];
      for (const event of events) {
        const data = event
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).replace(/^ /, ''))
          .join('\n');
        if (data) payloads.push(data);
      }
      return payloads;
    },
  };
}

/** The text fragment inside one OpenAI-compatible stream event, or '' for none. */
export function deltaFromSseData(data: string): string {
  if (data.trim() === '[DONE]') return '';
  try {
    const parsed = JSON.parse(data) as { choices?: { delta?: { content?: unknown } }[] };
    const content = parsed.choices?.[0]?.delta?.content;
    return typeof content === 'string' ? content : '';
  } catch {
    return '';
  }
}

/** Reads the whole stream, calling `onDelta` for every fragment; returns the full text. */
export async function readChatStream(reader: ByteReader, onDelta: (fragment: string) => void): Promise<string> {
  const decoder = createUtf8Decoder();
  const parser = createSseParser();
  let full = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    for (const payload of parser.push(decoder.decode(value))) {
      const fragment = deltaFromSseData(payload);
      if (!fragment) continue;
      full += fragment;
      onDelta(fragment);
    }
  }
  return full;
}
