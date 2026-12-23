-- 自動応答の「1人1回だけ反応する」設定（Lステップの「1人1回のみ」相当）。
-- 列と表を足すだけ（既存の行は変えない。既存の自動応答は only_once=0 のまま＝今まで通り毎回反応）。
ALTER TABLE auto_replies ADD COLUMN only_once INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS auto_reply_once (
  friend_id     TEXT NOT NULL,
  auto_reply_id TEXT NOT NULL,
  replied_at    TEXT NOT NULL,
  PRIMARY KEY (friend_id, auto_reply_id)
);
