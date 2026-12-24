-- 対応マーク（名前と色を自由に作れる）と、自動応答の曜日・祝日指定／キーワードに当てはまらないときの応答。
-- 表と列を足すだけ（既存の行は変えない）。
CREATE TABLE IF NOT EXISTS handling_marks (
  id              TEXT PRIMARY KEY,
  line_account_id TEXT,
  name            TEXT NOT NULL,
  color           TEXT NOT NULL DEFAULT '#5BC0DE',
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL
);
ALTER TABLE chats ADD COLUMN mark_id TEXT;
-- fallback=1: どのキーワードの自動応答にも当てはまらないときだけ返す
ALTER TABLE auto_replies ADD COLUMN fallback INTEGER NOT NULL DEFAULT 0;
-- weekdays: 応答する曜日（0=日〜6=土をカンマ区切り）。NULL はすべての曜日
ALTER TABLE auto_replies ADD COLUMN weekdays TEXT;
-- include_holidays=1: 曜日に当てはまらなくても祝日なら応答する
ALTER TABLE auto_replies ADD COLUMN include_holidays INTEGER NOT NULL DEFAULT 0;
-- set_mark_id: 応答したときに付ける対応マーク
ALTER TABLE auto_replies ADD COLUMN set_mark_id TEXT;
