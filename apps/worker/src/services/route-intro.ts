import { getFriendById, getMessageTemplateById } from '@line-crm/db';
import type { Message } from '@line-crm/line-sdk';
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
  return buildMessages(template.message_type, content, buildMessage);
}
