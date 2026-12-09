import { describe, expect, it, vi } from 'vitest';

const templates: Record<string, { message_type: string; message_content: string }> = {};
const friends: Record<string, unknown> = {};

vi.mock('@line-crm/db', async (orig) => ({
  ...(await orig<typeof import('@line-crm/db')>()),
  getMessageTemplateById: vi.fn(async (_db: unknown, id: string) => templates[id] ?? null),
  getFriendById: vi.fn(async (_db: unknown, id: string) => friends[id] ?? null),
}));

const { buildRouteIntroMessages } = await import('./route-intro.js');
const db = {} as D1Database;

describe('buildRouteIntroMessages', () => {
  it('expands name and form-answer metadata for each friend', async () => {
    templates.t1 = { message_type: 'text', message_content: '{{name}}さん 名前：{{metadata.名前}} 日程：{{metadata.日程}}' };
    friends.f1 = { id: 'f1', display_name: 'りえ', user_id: null, metadata: JSON.stringify({ 名前: '山田', 日程: '12月11日' }) };
    const out = await buildRouteIntroMessages(db, 't1', 'f1');
    expect(out).toEqual([{ type: 'text', text: 'りえさん 名前：山田 日程：12月11日' }]);
  });

  it('sends every message of a message group, text and image', async () => {
    const image = JSON.stringify({ originalContentUrl: 'https://example.com/a.png', previewImageUrl: 'https://example.com/a.png' });
    templates.t2 = {
      message_type: 'text',
      message_content: JSON.stringify({ $lineHarnessMessages: 1, items: [
        { messageType: 'text', messageContent: 'ありがとう {{name}}' },
        { messageType: 'image', messageContent: image },
      ] }),
    };
    friends.f2 = { id: 'f2', display_name: 'A', user_id: null, metadata: '{}' };
    const out = await buildRouteIntroMessages(db, 't2', 'f2');
    expect(out).toHaveLength(2);
    expect(out?.[0]).toEqual({ type: 'text', text: 'ありがとう A' });
    expect(out?.[1]).toMatchObject({ type: 'image', originalContentUrl: 'https://example.com/a.png' });
  });

  it('returns null when the template is missing', async () => {
    expect(await buildRouteIntroMessages(db, 'none', 'f1')).toBeNull();
  });
});
