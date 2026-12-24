import { jstNow } from './utils.js';
// =============================================================================
// Auto-Replies — Keyword-triggered automatic responses (L社 自動応答 equivalent)
// =============================================================================

export interface AutoReply {
  id: string;
  keyword: string;
  match_type: 'exact' | 'contains';
  response_type: string;
  response_content: string;
  template_id: string | null;
  line_account_id: string | null;
  is_active: number;
  /** 1 = 1人1回だけ反応する (Lステップの「1人1回のみ」) */
  only_once?: number;
  /** 1 = どのキーワードの自動応答にも当てはまらないときだけ返す */
  fallback?: number;
  /** 応答する曜日（0=日〜6=土のカンマ区切り）。null はすべて */
  weekdays?: string | null;
  /** 1 = 曜日に当てはまらなくても祝日なら応答する */
  include_holidays?: number;
  /** 応答したときに付ける対応マーク */
  set_mark_id?: string | null;
  created_at: string;
}

// ── CRUD ─────────────────────────────────────────────────────────────────────

export async function getAutoReplies(
  db: D1Database,
  lineAccountId?: string,
): Promise<AutoReply[]> {
  if (lineAccountId) {
    const result = await db
      .prepare(`SELECT * FROM auto_replies WHERE (line_account_id IS NULL OR line_account_id = ?) ORDER BY created_at DESC`)
      .bind(lineAccountId)
      .all<AutoReply>();
    return result.results;
  }
  const result = await db
    .prepare(`SELECT * FROM auto_replies ORDER BY created_at DESC`)
    .all<AutoReply>();
  return result.results;
}

export async function getAutoReplyById(
  db: D1Database,
  id: string,
): Promise<AutoReply | null> {
  return db
    .prepare(`SELECT * FROM auto_replies WHERE id = ?`)
    .bind(id)
    .first<AutoReply>();
}

export interface CreateAutoReplyInput {
  keyword: string;
  matchType?: 'exact' | 'contains';
  responseType?: string;
  responseContent: string;
  templateId?: string | null;
  lineAccountId?: string | null;
  onlyOnce?: boolean;
  fallback?: boolean;
  weekdays?: string | null;
  includeHolidays?: boolean;
  setMarkId?: string | null;
}

export async function createAutoReply(
  db: D1Database,
  input: CreateAutoReplyInput,
): Promise<AutoReply> {
  const id = crypto.randomUUID();
  const now = jstNow();

  await db
    .prepare(
      `INSERT INTO auto_replies
         (id, keyword, match_type, response_type, response_content,
          template_id, line_account_id, is_active, only_once, fallback, weekdays, include_holidays, set_mark_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.keyword,
      input.matchType ?? 'exact',
      input.responseType ?? 'text',
      input.responseContent,
      input.templateId ?? null,
      input.lineAccountId ?? null,
      input.onlyOnce ? 1 : 0,
      input.fallback ? 1 : 0,
      input.weekdays ?? null,
      input.includeHolidays ? 1 : 0,
      input.setMarkId ?? null,
      now,
    )
    .run();

  return (await getAutoReplyById(db, id))!;
}

export interface UpdateAutoReplyInput {
  keyword?: string;
  matchType?: 'exact' | 'contains';
  responseType?: string;
  responseContent?: string;
  templateId?: string | null;
  lineAccountId?: string | null;
  isActive?: boolean;
  onlyOnce?: boolean;
  fallback?: boolean;
  weekdays?: string | null;
  includeHolidays?: boolean;
  setMarkId?: string | null;
}

export async function updateAutoReply(
  db: D1Database,
  id: string,
  input: UpdateAutoReplyInput,
): Promise<AutoReply | null> {
  const existing = await getAutoReplyById(db, id);
  if (!existing) return null;

  const now = jstNow();

  await db
    .prepare(
      `UPDATE auto_replies
       SET keyword = ?,
           match_type = ?,
           response_type = ?,
           response_content = ?,
           template_id = ?,
           line_account_id = ?,
           is_active = ?,
           only_once = ?,
           fallback = ?,
           weekdays = ?,
           include_holidays = ?,
           set_mark_id = ?,
           created_at = ?
       WHERE id = ?`,
    )
    .bind(
      input.keyword ?? existing.keyword,
      input.matchType ?? existing.match_type,
      input.responseType ?? existing.response_type,
      input.responseContent ?? existing.response_content,
      'templateId' in input ? (input.templateId ?? null) : existing.template_id,
      'lineAccountId' in input ? (input.lineAccountId ?? null) : existing.line_account_id,
      'isActive' in input ? (input.isActive ? 1 : 0) : existing.is_active,
      'onlyOnce' in input ? (input.onlyOnce ? 1 : 0) : (existing.only_once ?? 0),
      'fallback' in input ? (input.fallback ? 1 : 0) : (existing.fallback ?? 0),
      'weekdays' in input ? (input.weekdays ?? null) : (existing.weekdays ?? null),
      'includeHolidays' in input ? (input.includeHolidays ? 1 : 0) : (existing.include_holidays ?? 0),
      'setMarkId' in input ? (input.setMarkId ?? null) : (existing.set_mark_id ?? null),
      existing.created_at,
      id,
    )
    .run();

  return getAutoReplyById(db, id);
}

export async function deleteAutoReply(db: D1Database, id: string): Promise<void> {
  await db.prepare(`DELETE FROM auto_replies WHERE id = ?`).bind(id).run();
}

/**
 * 1人1回だけの自動応答を、この友だちに使ったと記録する。
 * 記録できた (= まだ使っていなかった) ときだけ true。2回目以降は false。
 */
export async function claimAutoReplyOnce(
  db: D1Database,
  friendId: string,
  autoReplyId: string,
): Promise<boolean> {
  const res = await db
    .prepare(`INSERT OR IGNORE INTO auto_reply_once (friend_id, auto_reply_id, replied_at) VALUES (?, ?, ?)`)
    .bind(friendId, autoReplyId, jstNow())
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

/** 友だちのチャットに対応マークを付ける（チャット行がなければ作る）。 */
export async function setChatMarkForFriend(db: D1Database, friendId: string, markId: string | null): Promise<void> {
  const now = jstNow();
  await db
    .prepare(
      `INSERT OR IGNORE INTO chats (id, friend_id, status, last_message_at, created_at, updated_at)
       SELECT ?, ?, 'unread', ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM chats WHERE friend_id = ?)`,
    )
    .bind(crypto.randomUUID(), friendId, now, now, now, friendId)
    .run();
  await db.prepare(`UPDATE chats SET mark_id = ?, updated_at = ? WHERE friend_id = ?`).bind(markId, now, friendId).run();
}
