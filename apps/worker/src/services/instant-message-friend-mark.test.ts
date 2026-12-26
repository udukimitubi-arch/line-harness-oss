import { beforeEach, describe, expect, it, vi } from 'vitest';

// すぐ届く通の計測リンクに友だちの印（f=）が付くこと。
// 付かないと、LINEの外で開くリンク（openExternalBrowser=1）を押した人のタグが付かない。
const W = 'https://worker.example.com';
const URL_IN = `${W}/t/WOQNH7x?openExternalBrowser=1`;
const URL_OUT = `${URL_IN}&f=friend-1`;
const reply = vi.fn().mockResolvedValue(undefined);
const pushFirstStep = vi.fn().mockResolvedValue(true);
let actions: unknown[] = [];

vi.mock('@line-crm/line-sdk', () => ({
  LineClient: vi.fn().mockImplementation(() => ({ replyMessage: reply, pushMessage: vi.fn() })),
}));
vi.mock('./ad-conversion.js', () => ({ sendAdConversions: vi.fn() }));
vi.mock('./immediate-first-step.js', () => ({ pushImmediateFirstStep: pushFirstStep }));
vi.mock('@line-crm/db', async (orig) => ({
  ...(await orig<typeof import('@line-crm/db')>()),
  getActiveOutgoingWebhooksByEvent: vi.fn(async () => []),
  applyScoring: vi.fn(),
  getFriendScore: vi.fn(async () => 0),
  createAutomationLog: vi.fn(),
  getActiveAutomationsByEvent: vi.fn(async () => [
    { id: 'a1', line_account_id: null, conditions: '{}', actions: JSON.stringify(actions) },
  ]),
  enrollFriendInScenario: vi.fn(async () => ({ id: 'e1', current_step_order: -1 })),
  getMessageTemplateById: vi.fn(async () => ({ message_type: 'text', message_content: `オンクラスはこちら\n${URL_IN}` })),
  getFriendById: vi.fn(async () => ({ id: 'friend-1', display_name: 'A', user_id: null, metadata: '{}' })),
}));

const db = {
  prepare: (sql: string) => ({
    bind() { return this; },
    all: async () => ({ results: [] }),
    first: async () => (sql.includes('FROM friends WHERE id') ? { line_user_id: 'U1', display_name: 'A' } : null),
    run: async () => ({ success: true }),
  }),
} as unknown as D1Database;

const { fireEvent } = await import('./event-bus.js');
const { createTagAutomationDispatch } = await import('./tag-automation-context.js');
const { buildRouteIntroMessages } = await import('./route-intro.js');
const fire = (workerUrl?: string) => fireEvent(
  db, 'postback_received', { friendId: 'friend-1', eventData: { text: 'greet' }, replyToken: 'r' },
  'token', 'acc-1', createTagAutomationDispatch(workerUrl),
);

describe('instant messages carry the friend mark on tracked links', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('start_scenario hands the worker URL to the instant first step', async () => {
    actions = [{ type: 'start_scenario', params: { scenarioId: 's1' } }];
    await fire(W);
    expect(pushFirstStep).toHaveBeenCalledTimes(1);
    expect(pushFirstStep.mock.calls[0][3]).toMatchObject({ defaultAccessToken: 'token', workerUrl: W });
  });

  it('send_message appends f= and keeps openExternalBrowser', async () => {
    actions = [{ type: 'send_message', params: { messageType: 'text', content: `動画 ${URL_IN}` } }];
    await fire(W);
    expect(reply).toHaveBeenCalledWith('r', [{ type: 'text', text: `動画 ${URL_OUT}` }]);
  });

  it('send_message is unchanged when the worker URL is unknown', async () => {
    actions = [{ type: 'send_message', params: { messageType: 'text', content: URL_IN } }];
    await fire();
    expect(reply).toHaveBeenCalledWith('r', [{ type: 'text', text: URL_IN }]);
  });

  it('entry-route intro appends f= and keeps openExternalBrowser', async () => {
    expect(await buildRouteIntroMessages(db, 't1', 'friend-1', W)).toEqual([
      { type: 'text', text: `オンクラスはこちら\n${URL_OUT}` },
    ]);
  });
});
