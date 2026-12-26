import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFriendByLineUserId: vi.fn(),
  getLineAccounts: vi.fn(),
  resolveDefaultLineAccount: vi.fn(),
  upsertFriend: vi.fn(),
  getProfile: vi.fn(),
  tokens: [] as string[],
}));

vi.mock('@line-crm/db', () => ({
  getFriendByLineUserId: mocks.getFriendByLineUserId,
  getLineAccounts: mocks.getLineAccounts,
  resolveDefaultLineAccount: mocks.resolveDefaultLineAccount,
  upsertFriend: mocks.upsertFriend,
  jstNow: () => '2026-12-26T11:00:00+09:00',
}));
vi.mock('@line-crm/line-sdk', () => ({
  LineClient: class {
    constructor(token: string) {
      mocks.tokens.push(token);
    }
    getProfile = mocks.getProfile;
  },
}));

import { getOrRegisterLiffFriend } from './liff-friend-registration.js';

const header = (aud: string) => `Bearer h.${btoa(JSON.stringify({ aud }))}.s`;

function env() {
  const run = vi.fn(async () => ({ success: true }));
  const bind = vi.fn((..._a: unknown[]) => ({ run }));
  const prepare = vi.fn((_sql: string) => ({ bind }));
  return { bind, prepare, bindings: { DB: { prepare } as unknown as D1Database, LINE_CHANNEL_ACCESS_TOKEN: 'env-token' } };
}

beforeEach(() => {
  mocks.tokens.length = 0;
  mocks.getFriendByLineUserId.mockResolvedValue(null);
  mocks.getLineAccounts.mockResolvedValue([
    { id: 'acc-1', is_active: 1, login_channel_id: 'login-1', channel_access_token: 'token-1' },
    { id: 'acc-2', is_active: 1, login_channel_id: 'login-2', channel_access_token: 'token-2' },
  ]);
  mocks.resolveDefaultLineAccount.mockResolvedValue(null);
  mocks.getProfile.mockResolvedValue({ displayName: 'テスト' });
  mocks.upsertFriend.mockResolvedValue({ id: 'f-1', line_account_id: null });
});
afterEach(() => vi.clearAllMocks());

describe('getOrRegisterLiffFriend', () => {
  test('returns the existing friend without calling LINE', async () => {
    mocks.getFriendByLineUserId.mockResolvedValue({ id: 'f-0' });
    expect(await getOrRegisterLiffFriend(env().bindings, 'U1', header('login-1'))).toEqual({ id: 'f-0' });
    expect(mocks.getProfile).not.toHaveBeenCalled();
    expect(mocks.upsertFriend).not.toHaveBeenCalled();
  });

  test('registers an unknown friend on the account whose LIFF was opened', async () => {
    const e = env();
    const friend = await getOrRegisterLiffFriend(e.bindings, 'U1', header('login-2'));
    expect(friend).toMatchObject({ id: 'f-1', line_account_id: 'acc-2' });
    expect(mocks.tokens).toEqual(['token-2']);
    expect(e.bind).toHaveBeenCalledWith('acc-2', expect.any(String), 'f-1');
  });

  test('does not register someone who is not a friend', async () => {
    mocks.getProfile.mockRejectedValue(new Error('404 Not Found'));
    expect(await getOrRegisterLiffFriend(env().bindings, 'U1', header('login-1'))).toBeNull();
    expect(mocks.upsertFriend).not.toHaveBeenCalled();
  });

  test('uses the row created by a concurrent request', async () => {
    mocks.upsertFriend.mockRejectedValue(new Error('UNIQUE constraint failed'));
    mocks.getFriendByLineUserId.mockResolvedValueOnce(null).mockResolvedValue({ id: 'f-9' });
    expect(await getOrRegisterLiffFriend(env().bindings, 'U1', header('login-1'))).toEqual({ id: 'f-9' });
  });
});
