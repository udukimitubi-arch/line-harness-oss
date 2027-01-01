import { jstNow } from './utils.js';

/** 友だちでない人がタップした流入経路を記録する。最後にタップしたものだけを残す。 */
export async function saveFriendAddTap(
  db: D1Database,
  lineUserId: string,
  lineAccountId: string | null,
  refCode: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO friend_add_taps (line_user_id, line_account_id, ref_code, tapped_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (line_user_id, line_account_id)
       DO UPDATE SET ref_code = excluded.ref_code, tapped_at = excluded.tapped_at`,
    )
    .bind(lineUserId, lineAccountId ?? '', refCode, jstNow())
    .run();
}

/** 友だち追加の通知が来たときに、最後にタップした流入経路を取り出して消す。無ければ null。 */
export async function takeFriendAddTap(
  db: D1Database,
  lineUserId: string,
  lineAccountId: string | null,
): Promise<string | null> {
  const row = await db
    .prepare(
      `DELETE FROM friend_add_taps WHERE line_user_id = ? AND line_account_id = ? RETURNING ref_code`,
    )
    .bind(lineUserId, lineAccountId ?? '')
    .first<{ ref_code: string }>();
  return row?.ref_code ?? null;
}
