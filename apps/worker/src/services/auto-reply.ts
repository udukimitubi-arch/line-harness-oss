import type { LineClient, Message } from '@line-crm/line-sdk';
import { claimAutoReplyOnce, getLineAccountById, getTemplateById, setChatMarkForFriend } from '@line-crm/db';
import { isJapaneseHoliday } from './jp-holidays.js';
import type { AutoReply, Friend } from '@line-crm/db';
import { logOutgoingMessage } from './event-bus.js';
import { renderBroadcastMessageContent } from './render-message.js';
import {
  buildMessage,
  expandVariables,
  messageToLogPayload,
  resolveMetadata,
} from './step-delivery.js';

import { keywordMatches } from './keyword-match.js';
export { keywordMatches } from './keyword-match.js';

/**
 * auto_reply 行の content/type を resolve する。template_id が set なら templates
 * から取得、参照切れや NULL のときは inline response_content/response_type を使う。
 */
async function resolveAutoReplyContent(
  db: D1Database,
  rule: Pick<AutoReply, 'template_id' | 'response_type' | 'response_content'>,
): Promise<{ messageType: string; content: string }> {
  if (rule.template_id) {
    const tpl = await getTemplateById(db, rule.template_id);
    if (tpl) {
      return { messageType: tpl.message_type, content: tpl.message_content };
    }
  }
  return { messageType: rule.response_type, content: rule.response_content };
}

export interface MatchAndReplyResult {
  matched: boolean;
  replyTokenConsumed: boolean;
}

export type AutoReplySender = (replyToken: string, messages: Message[]) => Promise<void>;

function liffIdFromUrl(liffUrl?: string): string | null {
  if (!liffUrl) return null;
  try {
    const url = new URL(liffUrl);
    if (url.hostname !== 'liff.line.me') return null;
    return url.pathname.split('/').filter(Boolean)[0] ?? null;
  } catch {
    return null;
  }
}

async function resolveAutoReplyLiffId(
  db: D1Database,
  lineAccountId: string | null,
  fallbackLiffUrl?: string,
): Promise<string | null> {
  if (lineAccountId) {
    const account = await getLineAccountById(db, lineAccountId);
    return account?.is_active && account.liff_id ? account.liff_id : null;
  }
  return liffIdFromUrl(fallbackLiffUrl);
}

/**
 * incomingText を auto_replies (このアカウントのルール + グローバルルール) に
 * マッチさせ、最初にマッチしたルールで replyMessage を送って messages_log に
 * outgoing を記録する。webhook のテキストメッセージ経路と postback 経路の共通部。
 *
 * - silent タイプ: 返信せず matched=true だけ返す。テキスト経路では unread /
 *   push の抑止、postback 経路では「返信なしでタグだけ付ける」構成に使う。
 * - reply 失敗時も matched=true のまま (replyTokenConsumed=false)。呼び出し側は
 *   replyTokenConsumed=false のとき replyToken をイベントバスへ引き継げる。
 *
 * NOTE: auto-reply は replyMessage (無料・push 枠を消費しない) を使う。
 * replyToken の有効期限はイベントから約1分。
 */
export async function matchAndReply(
  db: D1Database,
  lineClient: LineClient,
  friend: Friend,
  incomingText: string,
  replyToken: string,
  opts: {
    lineAccountId?: string | null;
    workerUrl?: string;
    liffUrl?: string;
    logContext?: string;
    replyMessage?: AutoReplySender;
    /** Human message text is normalized; machine-defined postback data is opaque. */
    inputKind?: 'text' | 'postback';
    /** テスト用：現在時刻 */
    now?: Date;
  } = {},
): Promise<MatchAndReplyResult> {
  const { lineAccountId = null, workerUrl, liffUrl, logContext, replyMessage } = opts;

  // グローバルルール (line_account_id IS NULL) + このアカウントのルール。
  // lineAccountId が null のときは `= NULL` が偽になるのでグローバルのみ残る。
  const autoReplies = await db
    .prepare(
      `SELECT * FROM auto_replies
        WHERE is_active = 1 AND (line_account_id IS NULL OR line_account_id = ?)
        ORDER BY CASE WHEN id = 'builtin-mileage-wallet-keyword' THEN 0 ELSE 1 END,
                 created_at ASC`,
    )
    .bind(lineAccountId)
    .all<AutoReply>();

  // 1人1回だけのルールは、この友だちがまだ使っていないものだけを候補にする。
  // 使い済みなら次にマッチするルールへ進む (Lステップの「1人1回のみ」相当)。
  // 曜日・祝日の指定があるルールは、その日だけ候補にする。
  const now = opts.now ?? new Date();
  let rule: AutoReply | undefined;
  for (const r of autoReplies.results) {
    if (r.fallback) continue;
    if (!inReplySchedule(r, now)) continue;
    if (!keywordMatches(r, incomingText, { normalizeText: opts.inputKind !== 'postback' })) continue;
    if (r.only_once) {
      const claimed = await claimAutoReplyOnce(db, friend.id, r.id);
      if (!claimed) continue;
    }
    rule = r;
    break;
  }
  // どのキーワードにも当てはまらないときだけ返すルール（テキスト受信のみ）。
  // 返信はするが、要対応のメッセージとして扱う（matched=false で未読にする）。
  let isFallback = false;
  if (!rule && opts.inputKind !== 'postback' && !(await automationKeywordMatches(db, incomingText, lineAccountId))) {
    for (const r of autoReplies.results) {
      if (!r.fallback || !inReplySchedule(r, now)) continue;
      if (r.only_once) {
        const claimed = await claimAutoReplyOnce(db, friend.id, r.id);
        if (!claimed) continue;
      }
      rule = r;
      isFallback = true;
      break;
    }
  }
  if (!rule) return { matched: false, replyTokenConsumed: false };
  if (rule.set_mark_id) {
    try {
      await setChatMarkForFriend(db, friend.id, rule.set_mark_id);
    } catch (err) {
      console.error('auto-reply: set handling mark failed', err);
    }
  }
  if (isFallback) {
    if (rule.response_type === 'silent') return { matched: false, replyTokenConsumed: false };
  }
  if (rule.response_type === 'silent') return { matched: true, replyTokenConsumed: false };
  const matchedResult = !isFallback;

  let replyTokenConsumed = false;
  try {
    const resolvedMeta = await resolveMetadata(db, friend);
    const resolved = await resolveAutoReplyContent(db, rule);
    let expandedContent = expandVariables(
      resolved.content,
      { ...friend, metadata: resolvedMeta },
      workerUrl,
      resolved.messageType,
    );
    if (/\{\{\s*liff_id\s*\}\}/.test(expandedContent)) {
      const liffId = await resolveAutoReplyLiffId(db, lineAccountId, liffUrl);
      if (!liffId) {
        throw new Error('LIFF ID is not configured for the matched LINE account');
      }
      expandedContent = renderBroadcastMessageContent(
        resolved.messageType,
        expandedContent,
        { liffId },
      );
    }
    // 1:1 の返信なので、/t/ の計測リンクに友だちの印（f=）を付ける。外部ブラウザで開いてもタグが付く。
    if (workerUrl) {
      const { appendFriendToTrackedLinks } = await import('./auto-track.js');
      expandedContent = await appendFriendToTrackedLinks(db, expandedContent, workerUrl, friend.id);
    }
    const replyMsg = buildMessage(resolved.messageType, expandedContent);
    if (replyMessage) {
      await replyMessage(replyToken, [replyMsg]);
    } else {
      await lineClient.replyMessage(replyToken, [replyMsg]);
    }
    replyTokenConsumed = true;

    // 送信ログ（replyMessage = 無料）— derive content from the built reply
    // message so any cleanEmptyNodes / parse-failure fallback is reflected
    // in the dashboard.
    const replyPayload = messageToLogPayload(replyMsg);
    await logOutgoingMessage(db, {
      friendId: friend.id,
      messageType: replyPayload.messageType,
      content: replyPayload.content,
      deliveryType: 'reply',
      source: 'auto_reply',
      lineAccountId,
    });
  } catch (err) {
    console.error(`Failed to send auto-reply${logContext ? ` (${logContext})` : ''}`, err);
  }

  return { matched: matchedResult, replyTokenConsumed };
}

/** 曜日・祝日の指定に今日が当てはまるか（日本時間で判定）。指定がなければ常に true。 */
export function inReplySchedule(
  r: Pick<AutoReply, 'weekdays' | 'include_holidays'>,
  now: Date = new Date(),
): boolean {
  const days = (r.weekdays ?? '').split(',').map((x) => x.trim()).filter((x) => x !== '');
  if (days.length === 0) return true;
  const jst = new Date(now.getTime() + 9 * 60 * 60_000);
  if (days.includes(String(jst.getUTCDay()))) return true;
  if (r.include_holidays) {
    const ymd = jst.toISOString().slice(0, 10);
    return isJapaneseHoliday(ymd);
  }
  return false;
}

/**
 * キーワードで動く自動ルール（message_received の keyword / keyword_exact）に
 * 当てはまるテキストか。当てはまるときは「キーワードに当てはまらないとき」の応答を出さない。
 */
async function automationKeywordMatches(db: D1Database, text: string, lineAccountId: string | null): Promise<boolean> {
  try {
    const rows = await db
      .prepare(
        `SELECT conditions FROM automations
          WHERE is_active = 1 AND event_type = 'message_received'
            AND (line_account_id IS NULL OR line_account_id = ?)`,
      )
      .bind(lineAccountId)
      .all<{ conditions: string }>();
    const t = text.trim();
    for (const r of rows.results ?? []) {
      let c: { keyword?: string; keyword_exact?: string } = {};
      try { c = JSON.parse(r.conditions || '{}'); } catch { continue; }
      if (c.keyword_exact && c.keyword_exact.trim() === t) return true;
      if (c.keyword && t.includes(c.keyword)) return true;
    }
  } catch (err) {
    console.error('auto-reply: automation keyword check failed', err);
  }
  return false;
}
