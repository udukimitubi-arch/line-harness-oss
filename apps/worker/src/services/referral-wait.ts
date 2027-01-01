import { getEntryRoutes, getFriendById } from '@line-crm/db';

/**
 * 友だち追加の通知から、流入経路が分かるまで待つ最大の時間。
 * LIFF から経路が届くのは、友だち追加の 1〜14 秒後（実測）。waitUntil の上限 30 秒に収める。
 */
export const REFERRAL_WAIT_MS = 20_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 友だちの流入経路（ref_code）を返す。まだ届いていなければ、届くまで待つ。
 *
 * 経路を通った人には、その経路の動作だけを行う。経路が分かる前に
 * 「友だち追加時」の共通の動作（あいさつ・タグ）を始めないための待ち時間。
 * 流入経路を1つも作っていないアカウントでは、長く待たない。
 */
export async function waitForReferralCode(
  db: D1Database,
  friend: { id: string; ref_code?: string | null },
  eventTimestamp: number | undefined,
): Promise<string | null> {
  if (friend.ref_code) return friend.ref_code;
  const read = async () =>
    ((await getFriendById(db, friend.id)) as { ref_code?: string | null } | null)?.ref_code ?? null;

  for (let attempt = 0; attempt < 5; attempt++) {
    await sleep(200);
    const ref = await read();
    if (ref) return ref;
  }

  const routes = await getEntryRoutes(db).catch(() => []);
  if (!routes.some((route) => route.is_active)) return null;

  // 同じ通知に複数人の友だち追加が入っていても、待ち時間が人数分に延びないよう、
  // 友だち追加の時刻から数える。
  const now = Date.now();
  const startedAt = eventTimestamp && eventTimestamp <= now ? eventTimestamp : now;
  const deadline = Math.min(startedAt, now) + REFERRAL_WAIT_MS;
  while (Date.now() < deadline) {
    await sleep(1000);
    const ref = await read();
    if (ref) return ref;
  }
  return null;
}
