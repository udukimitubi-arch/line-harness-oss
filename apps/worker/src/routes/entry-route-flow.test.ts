import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { readdirSync, readFileSync } from 'node:fs';

/**
 * 友だち追加から届く文までを、本物の webhook と /api/liff/link に通して確かめる。
 * 流入経路を通った人には経路の文だけ、通っていない人には友だち追加時の共通の動作だけ。
 */
vi.mock('../durable-objects/tenant-scheduler.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  ensureSchedulerArmed: async () => {},
}));

const worker = (await import('../index.js')).default;

const SECRET = 'synthetic-channel-secret';
const USER = 'U' + 'a'.repeat(32);
const DB_DIR = '../../packages/db';

let sql: InstanceType<typeof Database>;
let pushed: string[];
let isLineFriend: boolean;

function d1(): D1Database {
  const prepare = (query: string) => {
    const make = (args: unknown[]) => ({
      bind: (...a: unknown[]) => make(a.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v))),
      first: async (col?: string) => {
        const row = sql.prepare(query).get(...args) as Record<string, unknown> | undefined;
        return row ? (col ? row[col] : row) : null;
      },
      all: async () => ({ results: sql.prepare(query).all(...args), success: true }),
      run: async () => {
        const st = sql.prepare(query);
        if (st.reader) return { results: st.all(...args), meta: { changes: 0 } };
        return { meta: { changes: st.run(...args).changes } };
      },
    });
    return make([]);
  };
  return { prepare, batch: async (list: Array<{ run(): unknown }>) => Promise.all(list.map((s) => s.run())) } as unknown as D1Database;
}

function env() {
  return {
    DB: d1(),
    LINE_CHANNEL_SECRET: SECRET,
    LINE_CHANNEL_ACCESS_TOKEN: 'token',
    LINE_LOGIN_CHANNEL_ID: 'login-a',
    LIFF_URL: 'https://liff.line.me/111-fixture',
    WORKER_URL: 'https://worker.example.com',
  } as never;
}

const pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {} } as unknown as ExecutionContext;

async function follow() {
  const body = JSON.stringify({
    destination: 'bot',
    events: [{ type: 'follow', timestamp: Date.now(), replyToken: 'rt', webhookEventId: 'we', source: { type: 'user', userId: USER }, mode: 'active' }],
  });
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))));
  return worker.fetch(new Request('https://worker.example.com/webhook', { method: 'POST', body, headers: { 'X-Line-Signature': sig } }), env(), ctx);
}

const link = (ref: string, extra: Record<string, unknown> = {}) =>
  worker.fetch(
    new Request('https://worker.example.com/api/liff/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'a.b.c', ref, ...extra }),
    }),
    env(),
    ctx,
  );

const settle = async () => { while (pending.length) await pending.shift(); };
const tags = () => (sql.prepare('SELECT t.name FROM friend_tags ft JOIN tags t ON t.id = ft.tag_id ORDER BY t.name').all() as { name: string }[]).map((t) => t.name);
const chat = () => (sql.prepare("SELECT content FROM messages_log WHERE direction = 'outgoing' ORDER BY created_at").all() as { content: string }[]).map((m) => m.content);

beforeEach(() => {
  pushed = [];
  isLineFriend = true;
  pending.length = 0;
  sql = new Database(':memory:');
  sql.exec(readFileSync(`${DB_DIR}/bootstrap.sql`, 'utf8'));
  sql.pragma('foreign_keys = OFF');
  sql.exec(`
    INSERT INTO line_accounts (id, channel_id, name, channel_access_token, channel_secret, login_channel_id, is_active) VALUES ('acc', 'ch', 'A', 'token', '${SECRET}', 'login-a', 1);
    INSERT INTO tags (id, name) VALUES ('t-route', '経路'), ('t-none', 'なし'), ('t-ig', 'IG');
    INSERT INTO message_templates (id, name, message_type, message_content) VALUES ('tpl', '案内', 'text', 'イベント案内');
    INSERT INTO entry_routes (id, ref_code, name, tag_id, intro_template_id, run_account_friend_add_scenarios, is_active) VALUES ('r1', 'route-1', '移行', 't-route', 'tpl', 0, 1);
    INSERT INTO message_templates (id, name, message_type, message_content) VALUES ('tpl3', '3択', 'text', '3択');
    INSERT INTO entry_routes (id, ref_code, name, tag_id, intro_template_id, run_account_friend_add_scenarios, intro_new_friends_only, is_active) VALUES ('r2', 'normal', 'Instagram', 't-ig', 'tpl3', 0, 1, 1);
    INSERT INTO automations (id, name, event_type, conditions, actions, is_active) VALUES ('au', 'あいさつ', 'friend_add', '{}',
      '[{"type":"add_tag","params":{"tagId":"t-none"}},{"type":"send_message","params":{"messageType":"text","content":"3択あいさつ"}}]', 1);
  `);
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/oauth2/v2.1/verify')) return Response.json({ sub: USER, name: 'テスト' });
    if (url.includes('/v2/bot/profile/')) {
      return isLineFriend ? Response.json({ userId: USER, displayName: 'テスト' }) : new Response('{}', { status: 404 });
    }
    if (url.includes('/v2/bot/message/')) {
      const body = JSON.parse(String(init?.body ?? (input instanceof Request ? await input.text() : '{}')));
      for (const m of body.messages) pushed.push(m.text);
      return Response.json({});
    }
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

/** 友だちでない人がURLをタップし、友だち追加し、画面に戻るまで。 */
async function tapThenAdd(...refs: string[]) {
  isLineFriend = false;
  for (const ref of refs) await link(ref, { isFriend: false });
  isLineFriend = true;
  await follow();
  await settle();
  await link(refs[refs.length - 1], { afterAdd: true });
  await settle();
}

describe('流入経路は、最後にタップしたURLで判断する', () => {
  it('移行のURLから友だち追加：案内とタグだけが1回。待たずに送り、チャットに残す', async () => {
    const started = Date.now();
    await tapThenAdd('route-1');
    expect(Date.now() - started).toBeLessThan(1000);
    expect(pushed).toEqual(['イベント案内']);
    expect(tags()).toEqual(['経路']);
    expect(chat()).toEqual(['イベント案内']);
    expect(sql.prepare('SELECT COUNT(*) AS n FROM ref_tracking').get()).toEqual({ n: 1 });
    expect(sql.prepare('SELECT ref_code FROM friends').get()).toEqual({ ref_code: 'route-1' });
  });

  it('普通のURLから友だち追加：3択とその経路のタグだけが1回', async () => {
    await tapThenAdd('normal');
    expect(pushed).toEqual(['3択']);
    expect(tags()).toEqual(['IG']);
  });

  it('2つのURLをタップした人は、最後のURLで判断する', async () => {
    await tapThenAdd('normal', 'route-1');
    expect(pushed).toEqual(['イベント案内']);
    expect(tags()).toEqual(['経路']);
  });

  it('URLを通らない人：友だち追加時の共通のあいさつだけを、待たずに送る', async () => {
    const started = Date.now();
    await follow();
    await settle();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(pushed).toEqual(['3択あいさつ']);
    expect(tags()).toEqual(['なし']);
  });

  it('前からの友だちが普通のURLをタップ：タグだけ付き、3択は送らない', async () => {
    expect((await link('normal', { isFriend: true })).status).toBe(200);
    await settle();
    expect(pushed).toEqual([]);
    expect(tags()).toEqual(['IG']);
  });

  it('前からの友だちが移行のURLをタップ：案内を送る', async () => {
    expect((await link('route-1', { isFriend: true })).status).toBe(200);
    await settle();
    expect(pushed).toEqual(['イベント案内']);
    expect(tags()).toEqual(['経路']);
    expect(chat()).toEqual(['イベント案内']);
  });

  it('ブロックしていた人がURLから戻ってきたときも、経路の動作だけ', async () => {
    await tapThenAdd('normal');
    sql.exec("UPDATE friends SET is_following = 0; UPDATE messages_log SET created_at = '2026-01-01T00:00:00.000+09:00'");
    pushed = [];
    await tapThenAdd('route-1');
    expect(pushed).toEqual(['イベント案内']);
  });

  it('タップしただけで友だち追加しない人には、何も送らず登録もしない', async () => {
    isLineFriend = false;
    await link('route-1', { isFriend: false });
    await settle();
    expect(pushed).toEqual([]);
    expect(sql.prepare('SELECT COUNT(*) AS n FROM friends').get()).toEqual({ n: 0 });
  });

  it('同じ友だち追加の通知が2回来ても、1回だけ送る', async () => {
    isLineFriend = false;
    await link('route-1', { isFriend: false });
    isLineFriend = true;
    await follow();
    await settle();
    await follow();
    await settle();
    expect(pushed).toEqual(['イベント案内']);
  });
});
