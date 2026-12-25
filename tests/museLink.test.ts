import { execFileSync } from 'node:child_process';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { callTermux } = vi.hoisted(() => ({ callTermux: vi.fn() }));
vi.mock('@/lib/tools/termuxClient', () => ({ callTermux }));

import { askMuseLink, museSpeech, pollMuseLink } from '@/lib/online/museLink';

describe('Muse over Tailscale', () => {
  beforeEach(() => {
    callTermux.mockReset();
  });

  it('says a question was taken only when Muse is connected', async () => {
    callTermux.mockResolvedValueOnce({ queued: true, id: 'q1' });
    expect(await askMuseLink('hi')).toBe(true);
    callTermux.mockResolvedValueOnce({ queued: false });
    expect(await askMuseLink('hi')).toBe(false);
  });

  it('falls back quietly when the bridge is not there', async () => {
    callTermux.mockRejectedValue(new Error('TERMUX_NOT_CONFIGURED'));
    expect(await askMuseLink('hi')).toBe(false);
    expect(await pollMuseLink()).toBeNull();
  });

  it('keeps only well-formed messages and names them as Muse', async () => {
    callTermux.mockResolvedValueOnce({ online: true, items: [{ kind: 'answer', text: 'Go in April.' }, { kind: 'run', text: 'x' }, { kind: 'say', text: ' ' }] });
    const messages = await pollMuseLink();
    expect(messages).toEqual([{ kind: 'answer', text: 'Go in April.' }]);
    expect(museSpeech(messages ?? [], false)).toBe('Muse says: Go in April.');
  });

  it('the MCP server on the phone passes its own HTTP tests', () => {
    execFileSync('python3', ['termux/test_muse_link.py'], { stdio: 'pipe' });
  }, 30_000);
});
