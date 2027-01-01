/**
 * フォームの前に出す友だち追加の画面。
 *
 * 友だちでない人はフォームの送信ができない（回答を誰にも結び付けられない）ため、
 * 入力の前に友だち追加をしてもらい、追加を確認できたらフォームへ進む。
 */
interface GateLiff {
  getFriendship(): Promise<{ friendFlag: boolean }>;
  isInClient?(): boolean;
  /** LIFF v2.28.0 以降。この画面の上に友だち追加の確認を出す。 */
  requestFriendship?(): Promise<void>;
}

const POLL_MS = 2000;

/** 友だちかどうか。確認できないときは null（従来どおりフォームを出す）。 */
export async function readFriendFlag(liff: GateLiff): Promise<boolean | null> {
  try {
    return (await liff.getFriendship()).friendFlag;
  } catch {
    return null;
  }
}

/** 友だちなら即解決する。友だちでなければ追加の画面を出し、追加されるまで待つ。 */
export async function ensureFriend(
  liff: GateLiff,
  botBasicId: string,
  doc: Document = document,
): Promise<void> {
  // 追加先が分からないと進めなくなるので、その場合は画面を出さない。
  if (!botBasicId || (await readFriendFlag(liff)) !== false) return;
  const container = doc.getElementById('app');
  if (!container) return;

  container.innerHTML = `
    <div class="card">
      <h2>友だち追加のお願い</h2>
      <p class="message">お申し込み・ご回答の前に、<br>公式LINEの友だち追加をお願いします。</p>
      <a class="add-friend-btn" id="friendGateAdd">友だち追加する</a>
      <p class="sub-message">追加したら、この画面に戻ってください。<br>自動でフォームが開きます。</p>
      <p class="sub-message" id="friendGateStatus"></p>
      <button type="button" id="friendGateNext" style="margin-top:12px;padding:10px 16px;border:1px solid #06C755;border-radius:8px;background:#fff;color:#06C755;font-size:14px;font-weight:600">追加したので、フォームへ進む</button>
    </div>
  `;
  container.querySelector<HTMLAnchorElement>('#friendGateAdd')!.href =
    `https://line.me/R/ti/p/${encodeURIComponent(botBasicId)}`;

  await new Promise<void>((resolve) => {
    let done = false;
    const check = async (manual = false) => {
      if (done) return;
      const flag = await readFriendFlag(liff);
      if (done) return;
      if (flag === true) {
        done = true;
        clearInterval(timer);
        doc.removeEventListener('visibilitychange', onVisible);
        resolve();
      } else if (manual) {
        container.querySelector('#friendGateStatus')!.textContent =
          'まだ友だち追加を確認できていません。追加してから、もう一度押してください。';
      }
    };
    const onVisible = () => {
      if (doc.visibilityState === 'visible') void check();
    };
    const timer = setInterval(onVisible, POLL_MS);
    doc.addEventListener('visibilitychange', onVisible);
    container.querySelector('#friendGateNext')!.addEventListener('click', () => void check(true));

    // 画面を移らずに追加できる確認を先に出す。使えない環境や「追加しない」を選んだ人には、
    // 上のボタンが残る。
    if (liff.isInClient?.() && typeof liff.requestFriendship === 'function') {
      liff.requestFriendship().then(() => check()).catch(() => {});
    }
  });
}
