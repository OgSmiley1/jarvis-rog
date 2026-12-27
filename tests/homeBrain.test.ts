import { describe, expect, it } from 'vitest';
import { isPrivateHost, parseHomeBrainUrl } from '@/lib/online/homeBrain';

describe('isPrivateHost', () => {
  it('accepts Tailscale, home-network and loopback addresses', () => {
    for (const host of ['100.101.102.103', '100.64.0.1', '100.127.255.254', '192.168.1.20', '10.0.0.5', '172.16.0.1', '172.31.9.9', '127.0.0.1', 'localhost', 'mypc.tail1234.ts.net', 'desk.local']) {
      expect(isPrivateHost(host), host).toBe(true);
    }
  });
  it('refuses everything public', () => {
    for (const host of ['8.8.8.8', '100.63.0.1', '100.128.0.1', '172.32.0.1', '192.169.1.1', 'api.openai.com', 'example.com', '999.1.1.1']) {
      expect(isPrivateHost(host), host).toBe(false);
    }
  });
});

describe('parseHomeBrainUrl', () => {
  const ok = (input: string) => {
    const result = parseHomeBrainUrl(input);
    if (!result.ok) throw new Error(result.reason);
    return result.endpoint;
  };
  it('normalises every spelling to the chat endpoint', () => {
    const want = 'http://100.101.102.103:11434/v1/chat/completions';
    expect(ok('100.101.102.103:11434')).toBe(want);
    expect(ok('http://100.101.102.103:11434')).toBe(want);
    expect(ok('http://100.101.102.103:11434/v1')).toBe(want);
    expect(ok('http://100.101.102.103:11434/v1/')).toBe(want);
    expect(ok('http://100.101.102.103:11434/v1/chat/completions')).toBe(want);
    expect(ok('https://mypc.tail1234.ts.net/v1')).toBe('https://mypc.tail1234.ts.net/v1/chat/completions');
  });
  it('refuses empty, nonsense and public addresses with a reason', () => {
    expect(parseHomeBrainUrl('')).toMatchObject({ ok: false });
    expect(parseHomeBrainUrl('https://api.openai.com/v1')).toMatchObject({ ok: false });
    const refused = parseHomeBrainUrl('8.8.8.8:11434');
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toMatch(/Tailscale/);
  });
});
