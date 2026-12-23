-- フレックスメッセージの「1通につき1回だけ押せる」ボタンの押下記録。
-- message_key は送ったメッセージ1通ごとに付ける番号。新しく送ったメッセージは別の番号になるので、また押せる。
-- 表を足すだけ（既存の行は変えない）。1タップにつき1行の INSERT OR IGNORE。
CREATE TABLE IF NOT EXISTS flex_tap_once (
  friend_id   TEXT NOT NULL,
  message_key TEXT NOT NULL,
  tapped_at   TEXT NOT NULL,
  PRIMARY KEY (friend_id, message_key)
);
