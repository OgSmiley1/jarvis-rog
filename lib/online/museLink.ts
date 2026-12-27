import { callTermux } from '@/lib/tools/termuxClient';

/**
 * Muse over Tailscale. Muse connects to a small MCP server in Termux on this
 * phone; JARVIS talks only to that local bridge. See termux/jarvis_bridge/muse_link.py.
 */
export interface MuseMessage {
  kind: 'answer' | 'say';
  text: string;
}

const TIMEOUT_MS = 2_000;
export const POLL_MS = 3_000;
/** Bridge not set up or not running: look again rarely. */
export const POLL_IDLE_MS = 30_000;

async function call(action: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown> | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    return (await callTermux(action, params, abort.signal)) as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** True when Muse is connected and has been given the question. */
export async function askMuseLink(question: string): Promise<boolean> {
  return (await call('muse.ask', { question }))?.queued === true;
}

/** New words from Muse; null when the link is not running. */
export async function pollMuseLink(): Promise<MuseMessage[] | null> {
  const result = await call('muse.poll');
  if (!result || !Array.isArray(result.items)) return null;
  return (result.items as Partial<MuseMessage>[]).filter(
    (item): item is MuseMessage => (item.kind === 'answer' || item.kind === 'say') && typeof item.text === 'string' && item.text.trim() !== '',
  );
}

/** Always named as Muse's words, so they are never mistaken for JARVIS's own. */
export function museSpeech(messages: MuseMessage[], arabic: boolean): string {
  return `${arabic ? 'ميوز يقول' : 'Muse says'}: ${messages.map((message) => message.text.trim()).join('\n')}`;
}
