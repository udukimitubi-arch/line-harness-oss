import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureFriend, readFriendFlag } from './friend-gate.js';

function fakeDoc() {
  const clicks: Array<() => void> = [];
  const els: Record<string, any> = {
    '#friendGateAdd': { href: '' },
    '#friendGateStatus': { textContent: '' },
    '#friendGateNext': { addEventListener: (_: string, f: () => void) => clicks.push(f) },
  };
  const app = { innerHTML: '', querySelector: (s: string) => els[s] };
  const doc = {
    visibilityState: 'visible',
    getElementById: () => app,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as Document;
  return { app, doc, els, clicks };
}

afterEach(() => vi.useRealTimers());

describe('ensureFriend', () => {
  it('友だちなら画面を出さずに進む', async () => {
    const { app, doc } = fakeDoc();
    await ensureFriend({ getFriendship: async () => ({ friendFlag: true }) }, '@x', doc);
    expect(app.innerHTML).toBe('');
  });

  it('友だちか確認できないとき・追加先が分からないときは、従来どおり進む', async () => {
    const { app, doc } = fakeDoc();
    await ensureFriend({ getFriendship: async () => { throw new Error('x'); } }, '@x', doc);
    await ensureFriend({ getFriendship: async () => ({ friendFlag: false }) }, '', doc);
    expect(app.innerHTML).toBe('');
    expect(await readFriendFlag({ getFriendship: async () => { throw new Error('x'); } })).toBeNull();
  });

  it('友だちでない人には追加の画面を出し、追加されたら自動で進む', async () => {
    vi.useFakeTimers();
    const { app, doc, els, clicks } = fakeDoc();
    let friend = false;
    let passed = false;
    const p = ensureFriend({ getFriendship: async () => ({ friendFlag: friend }) }, '@797dhiks', doc).then(() => { passed = true; });
    await vi.advanceTimersByTimeAsync(2100);
    expect(app.innerHTML).toContain('友だち追加する');
    expect(els['#friendGateAdd'].href).toBe('https://line.me/R/ti/p/%40797dhiks');
    clicks[0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(els['#friendGateStatus'].textContent).toContain('まだ');
    expect(passed).toBe(false);
    friend = true;
    await vi.advanceTimersByTimeAsync(2100);
    await p;
    expect(passed).toBe(true);
  });

  it('LINEの中では友だち追加の確認をその場で出し、追加されたらすぐフォームへ進む', async () => {
    const { doc } = fakeDoc();
    let friend = false;
    const requestFriendship = vi.fn(async () => { friend = true; });
    await ensureFriend({ getFriendship: async () => ({ friendFlag: friend }), isInClient: () => true, requestFriendship }, '@x', doc);
    expect(requestFriendship).toHaveBeenCalledTimes(1);
  });

  it('確認を出せなかったときは、ボタンの画面が残る', async () => {
    vi.useFakeTimers();
    const { app, doc } = fakeDoc();
    let friend = false;
    const p = ensureFriend({ getFriendship: async () => ({ friendFlag: friend }), isInClient: () => true, requestFriendship: async () => { throw new Error('x'); } }, '@x', doc);
    await vi.advanceTimersByTimeAsync(0);
    expect(app.innerHTML).toContain('友だち追加する');
    friend = true;
    await vi.advanceTimersByTimeAsync(2100);
    await p;
  });
});
