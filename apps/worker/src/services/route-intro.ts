import { getFriendById, getMessageTemplateById } from '@line-crm/db';
import type { Message } from '@line-crm/line-sdk';
import { appendFriendToTrackedLinks } from './auto-track.js';
import { buildMessages } from './message-group.js';
import { buildMessage, expandVariables } from './step-delivery.js';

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
