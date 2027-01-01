import { getFriendById, getMessageTemplateById, jstNow, toJstString } from '@line-crm/db';
import type { Message } from '@line-crm/line-sdk';
import { appendFriendToTrackedLinks } from './auto-track.js';
import { buildMessages, messagesToLogPayload } from './message-group.js';
import { buildMessage, expandVariables, messageToLogPayload } from './step-delivery.js';

/**
 * 流入経路の「追加直後に送るテンプレート」を、送れる LINE メッセージにする。
 * 本文の差し込み（{{name}}・{{metadata.KEY}} など）を友だちごとに展開する。
 * メッセージグループ（最大5通）はそのまま全部送る。
 * テンプレートが無いときは null。
 */
export async function buildRouteIntroMessages(
  db: D1Database,
  templateId: string,
  friendId: string,
  apiOrigin?: string,
): Promise<Message[] | null> {
  const template = await getMessageTemplateById(db, templateId);
  if (!template) return null;
  const friend = await getFriendById(db, friendId);
  const content = friend
    ? expandVariables(template.message_content, friend as Parameters<typeof expandVariables>[1], apiOrigin, template.message_type)
    : template.message_content;
  // 1:1 の送信なので、/t/ の計測リンクに友だちの印（f=）を付ける。外部ブラウザで開いてもタグが付く。
  const decorated = apiOrigin ? await appendFriendToTrackedLinks(db, content, apiOrigin, friendId) : content;
  return buildMessages(template.message_type, decorated, buildMessage);
}

/** 同じ経路の文を二重に送らないための時間（秒）。この時間を過ぎてURLを押し直した人には、もう一度送る。 */
const INTRO_DEDUP_SECONDS = 60;

/**
 * 流入経路の「追加直後に送るテンプレート」を送り、チャット（messages_log）に記録する。
 *
 * 新しい友だちには follow webhook と LIFF の /api/liff/link の両方がここへ来る。
 * 記録の追加を「直近に同じ経路の文が無いときだけ」の1文で行い、先に記録できた側だけが送る。
 * 送信に失敗したら記録を消し、送っていない文がチャットに残らないようにする。
 */
export async function sendRouteIntro(
  db: D1Database,
  client: { pushMessage(to: string, messages: Message[]): Promise<unknown> },
  input: {
    templateId: string;
    friendId: string;
    lineUserId: string;
    lineAccountId?: string | null;
    apiOrigin?: string;
  },
): Promise<boolean> {
  const messages = await buildRouteIntroMessages(db, input.templateId, input.friendId, input.apiOrigin);
  if (!messages) return false;

  const log = messagesToLogPayload(messages, messageToLogPayload);
  const logId = crypto.randomUUID();
  const now = jstNow();
  const claimed = await db
    .prepare(
      `INSERT INTO messages_log (id, friend_id, direction, message_type, content, delivery_type, source, line_account_id, template_id_at_send, created_at)
       SELECT ?, ?, 'outgoing', ?, ?, 'push', 'entry_route', ?, ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM messages_log
         WHERE friend_id = ? AND source = 'entry_route' AND template_id_at_send = ? AND created_at > ?
       )`,
    )
    .bind(
      logId, input.friendId, log.messageType, log.content, input.lineAccountId ?? null, input.templateId, now,
      input.friendId, input.templateId, toJstString(new Date(Date.parse(now) - INTRO_DEDUP_SECONDS * 1000)),
    )
    .run();
  if (!claimed.meta.changes) return false;

  try {
    await client.pushMessage(input.lineUserId, messages);
    return true;
  } catch (err) {
    await db.prepare('DELETE FROM messages_log WHERE id = ?').bind(logId).run();
    throw err;
  }
}
