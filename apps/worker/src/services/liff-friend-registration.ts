import { LineClient } from '@line-crm/line-sdk';
import {
  getFriendByLineUserId,
  getLineAccounts,
  jstNow,
  resolveDefaultLineAccount,
  upsertFriend,
} from '@line-crm/db';
import type { Friend } from '@line-crm/db';

interface RegistrationEnv {
  DB: D1Database;
  LINE_CHANNEL_ACCESS_TOKEN: string;
}

/**
 * LIFF を開いた LINE ログインチャネル（ID トークンの aud）。
 * 署名の検証は verifyCallerLineUserId が済ませている前提で、値を読むだけ。
 */
function loginChannelOf(authHeader: string | undefined): string | null {
  try {
    const payload = authHeader?.slice('Bearer '.length).trim().split('.')[1];
    if (!payload) return null;
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { aud?: unknown };
    return typeof json.aud === 'string' ? json.aud : null;
  } catch {
    return null;
  }
}

/**
 * フォームを開いた人の friend 行を返す。無ければその場で登録する。
 *
 * 公式LINEの友だちでも、LINE Harness をつなぐ前からの友だちは、メッセージ送信など
 * の動きがあるまで friends に行が無い。フォームは開けるのに送信だけが
 * 「Friend not found」で失敗するため、開いた時点（と送信時の保険）で登録する。
 *
 * - LINE のプロフィール取得が通った人だけ登録する。友だちでない人・ブロック中の人は
 *   LINE が 404 を返すので登録されない（null を返す）。
 * - friend_add は発火しない。もともと友だちの人に、あいさつやシナリオを送らないため。
 *
 * lineUserId は verifyCallerLineUserId で検証済みの値だけを渡すこと。
 */
export async function getOrRegisterLiffFriend(
  env: RegistrationEnv,
  lineUserId: string,
  authHeader: string | undefined,
): Promise<Friend | null> {
  const db = env.DB;
  const existing = await getFriendByLineUserId(db, lineUserId);
  if (existing) return existing;

  try {
    const loginChannelId = loginChannelOf(authHeader);
    const account =
      (loginChannelId
        ? (await getLineAccounts(db)).find(
            (a) => a.is_active && a.login_channel_id === loginChannelId,
          )
        : undefined) ?? (await resolveDefaultLineAccount(db));

    const profile = await new LineClient(
      account?.channel_access_token || env.LINE_CHANNEL_ACCESS_TOKEN,
    ).getProfile(lineUserId);

    const friend = await upsertFriend(db, {
      lineUserId,
      displayName: profile.displayName ?? null,
      pictureUrl: profile.pictureUrl ?? null,
      statusMessage: profile.statusMessage ?? null,
    });
    if (!account || friend.line_account_id === account.id) return friend;

    await db
      .prepare('UPDATE friends SET line_account_id = ?, updated_at = ? WHERE id = ? AND line_account_id IS NULL')
      .bind(account.id, jstNow(), friend.id)
      .run();
    return { ...friend, line_account_id: friend.line_account_id ?? account.id };
  } catch (err) {
    // 同時に2回開かれた・webhook と重なった場合は、先に登録された行を使う。
    const raced = await getFriendByLineUserId(db, lineUserId);
    if (!raced) {
      console.warn('[liff] friend registration skipped:', err instanceof Error ? err.message : err);
    }
    return raced;
  }
}
