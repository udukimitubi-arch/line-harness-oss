import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { LineClient } from '@line-crm/line-sdk';
import type { Friend } from '@line-crm/db';

const claimed = vi.hoisted(() => new Set<string>());
const claimAutoReplyOnce = vi.hoisted(() => vi.fn(async (_db: unknown, friendId: string, id: string) => {
  const k = `${friendId}:${id}`;
  if (claimed.has(k)) return false;
  claimed.add(k);
  return true;
}));

vi.mock('@line-crm/db', () => ({
  getLineAccountById: vi.fn(),
  getTemplateById: vi.fn(),
  claimAutoReplyOnce,
  setChatMarkForFriend: vi.fn(),
}));
vi.mock('./event-bus.js', () => ({ logOutgoingMessage: vi.fn() }));
vi.mock('./step-delivery.js', () => ({
  resolveMetadata: vi.fn().mockResolvedValue({}),
  expandVariables: vi.fn((content: string) => content),
  buildMessage: vi.fn((_t: string, content: string) => ({ type: 'text', text: content })),
  messageToLogPayload: vi.fn(() => ({ messageType: 'text', content: 'text' })),
}));

import { matchAndReply } from './auto-reply.js';

const friend = { id: 'f1', line_account_id: 'a1', metadata: '{}' } as unknown as Friend;
const row = (id: string, content: string, onlyOnce: number) => ({
  id, keyword: 'カタカナ', match_type: 'exact', response_type: 'text', response_content: content,
  template_id: null, line_account_id: 'a1', is_active: 1, only_once: onlyOnce, created_at: '2026-01-01',
});

function db(rows: unknown[]) {
  const st = { bind: vi.fn(), all: vi.fn().mockResolvedValue({ results: rows }) };
  st.bind.mockReturnValue(st);
  return { prepare: vi.fn().mockReturnValue(st) } as unknown as D1Database;
}

beforeEach(() => { claimed.clear(); vi.clearAllMocks(); });

describe('1人1回だけの自動応答', () => {
  test('1回目は返信し、2回目は返信しない', async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    const d = db([row('r1', 'A', 1)]);
    const first = await matchAndReply(d, {} as LineClient, friend, 'カタカナ', 't1', { lineAccountId: 'a1', replyMessage: reply });
    const second = await matchAndReply(d, {} as LineClient, friend, 'カタカナ', 't2', { lineAccountId: 'a1', replyMessage: reply });
    expect(first.matched).toBe(true);
    expect(second.matched).toBe(false);
    expect(reply).toHaveBeenCalledTimes(1);
  });

  test('使い済みなら次にマッチするルールで返信する', async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    const d = db([row('r1', 'A', 1), row('r2', 'B', 1)]);
    await matchAndReply(d, {} as LineClient, friend, 'カタカナ', 't1', { lineAccountId: 'a1', replyMessage: reply });
    await matchAndReply(d, {} as LineClient, friend, 'カタカナ', 't2', { lineAccountId: 'a1', replyMessage: reply });
    expect(reply.mock.calls.map((c) => c[1][0].text)).toEqual(['A', 'B']);
  });

  test('1回だけでない自動応答は毎回返信し、記録もしない', async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    const d = db([row('r1', 'A', 0)]);
    await matchAndReply(d, {} as LineClient, friend, 'カタカナ', 't1', { lineAccountId: 'a1', replyMessage: reply });
    await matchAndReply(d, {} as LineClient, friend, 'カタカナ', 't2', { lineAccountId: 'a1', replyMessage: reply });
    expect(reply).toHaveBeenCalledTimes(2);
    expect(claimAutoReplyOnce).not.toHaveBeenCalled();
  });
});

describe('曜日・祝日指定と、キーワードに当てはまらないときの応答', () => {
  const fb = (extra: Record<string, unknown>) => ({ ...row('fb', '休日です', 0), keyword: '*', fallback: 1, weekdays: '0,6', include_holidays: 1, set_mark_id: 'mark-1', ...extra });
  const sat = new Date('2026-12-26T03:00:00Z'); // 土曜 12:00 JST
  const wed = new Date('2026-12-23T03:00:00Z'); // 水曜
  const holiday = new Date('2027-01-11T03:00:00Z'); // 成人の日（月曜）

  test('土曜はどのキーワードにも当てはまらないメッセージに返し、未読扱いのまま', async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    const r = await matchAndReply(db([fb({})]), {} as LineClient, friend, 'こんにちは', 't', { lineAccountId: 'a1', replyMessage: reply, now: sat });
    expect(reply).toHaveBeenCalledTimes(1);
    expect(r.matched).toBe(false);
    expect(r.replyTokenConsumed).toBe(true);
  });
  test('平日は返さない', async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    await matchAndReply(db([fb({})]), {} as LineClient, friend, 'こんにちは', 't', { lineAccountId: 'a1', replyMessage: reply, now: wed });
    expect(reply).not.toHaveBeenCalled();
  });
  test('祝日は平日でも返す', async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    await matchAndReply(db([fb({})]), {} as LineClient, friend, 'こんにちは', 't', { lineAccountId: 'a1', replyMessage: reply, now: holiday });
    expect(reply).toHaveBeenCalledTimes(1);
  });
  test('キーワードに当てはまれば、そちらを返す', async () => {
    const reply = vi.fn().mockResolvedValue(undefined);
    await matchAndReply(db([fb({}), row('k', 'キーワード返信', 0)]), {} as LineClient, friend, 'カタカナ', 't', { lineAccountId: 'a1', replyMessage: reply, now: sat });
    expect(reply.mock.calls[0][1][0].text).toBe('キーワード返信');
  });
});
