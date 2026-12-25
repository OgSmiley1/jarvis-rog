/**
 * The home brain: a model running on a computer the owner controls, reached
 * over Tailscale or the home network. No account, no key, no bill — and the
 * words never go to a third party.
 *
 * Only private addresses are accepted. A typo or a pasted public URL must not
 * quietly send the owner's voice to a server he does not run.
 */

export type HomeBrainAddress = { ok: true; endpoint: string; host: string } | { ok: false; reason: string };

/** 10.x, 172.16–31.x, 192.168.x, loopback, link-local and Tailscale's 100.64.0.0/10. */
export function isPrivateHost(host: string): boolean {
  const name = host.toLowerCase();
  if (name === 'localhost' || name.endsWith('.local') || name.endsWith('.ts.net')) return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(name);
  if (!match) return false;
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => part > 255)) return false;
  const a = parts[0] ?? 0;
  const b = parts[1] ?? 0;
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return a === 100 && b >= 64 && b <= 127;
}

/**
 * "100.101.102.103:11434", "http://mypc.tail1234.ts.net:11434/v1" and the full
 * chat URL all normalise to the same OpenAI-compatible endpoint.
 */
export function parseHomeBrainUrl(input: string): HomeBrainAddress {
  const raw = input.trim();
  if (!raw) return { ok: false, reason: 'Enter the address of the computer, for example 100.101.102.103:11434' };
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  const match = /^(https?):\/\/([^/?#:]+)(?::(\d{1,5}))?(\/[^?#]*)?/i.exec(withScheme);
  if (!match) return { ok: false, reason: 'That does not look like an address' };
  const scheme = match[1] ?? 'http';
  const host = match[2] ?? '';
  const port = match[3];
  const path = match[4] ?? '';
  if (!isPrivateHost(host)) {
    return { ok: false, reason: 'Only your own computer is allowed here: a Tailscale (100.x or .ts.net) or home-network address' };
  }
  const base = path.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '').replace(/\/v1$/i, '');
  return { ok: true, host, endpoint: `${scheme.toLowerCase()}://${host}${port ? `:${port}` : ''}${base}/v1/chat/completions` };
}
