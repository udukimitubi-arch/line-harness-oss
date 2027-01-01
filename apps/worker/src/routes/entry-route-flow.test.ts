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

const link = (ref: string) =>
  worker.fetch(
    new Request('https://worker.example.com/api/liff/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'a.b.c', ref }),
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
    INSERT INTO tags (id, name) VALUES ('t-route', '経路'), ('t-none', 'なし');
    INSERT INTO message_templates (id, name, message_type, message_content) VALUES ('tpl', '案内', 'text', 'イベント案内');
    INSERT INTO entry_routes (id, ref_code, name, tag_id, intro_template_id, run_account_friend_add_scenarios, is_active) VALUES ('r1', 'route-1', '移行', 't-route', 'tpl', 0, 1);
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

describe('流入経路を通った人には、経路の動作だけを行う', () => {
  it('経路が友だち追加の3秒後に届いても、経路の文だけを1回送り、チャットに残す', async () => {
    await follow();
    await new Promise((r) => setTimeout(r, 3000));
    expect((await link('route-1')).status).toBe(200);
    await settle();
    expect(pushed).toEqual(['イベント案内']);
    expect(tags()).toEqual(['経路']);
    expect(chat()).toEqual(['イベント案内']);
  }, 30_000);

  it('経路がすぐに届いたときも、二重に送らない', async () => {
    await follow();
    await new Promise((r) => setTimeout(r, 100));
    await link('route-1');
    await settle();
    expect(pushed).toEqual(['イベント案内']);
    expect(tags()).toEqual(['経路']);
  }, 30_000);

  it('前から友だちで LINE Harness に登録がない人も、登録して経路の文を送る', async () => {
    expect((await link('route-1')).status).toBe(200);
    await settle();
    expect(pushed).toEqual(['イベント案内']);
    expect(tags()).toEqual(['経路']);
    expect(chat()).toEqual(['イベント案内']);
  });

  it('友だちでない人は登録せず、何も送らない', async () => {
    isLineFriend = false;
    expect((await link('route-1')).status).toBe(404);
    expect(pushed).toEqual([]);
    expect(sql.prepare('SELECT COUNT(*) AS n FROM friends').get()).toEqual({ n: 0 });
  });

  it('経路を通っていない人には、友だち追加時の共通の動作だけを行う', async () => {
    await follow();
    await settle();
    expect(pushed).toEqual(['3択あいさつ']);
    expect(tags()).toEqual(['なし']);
  }, 30_000);
});
