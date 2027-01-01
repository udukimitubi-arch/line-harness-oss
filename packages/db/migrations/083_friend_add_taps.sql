-- 友だちになる前に最後にタップした流入経路のURL。友だち追加の通知が来たら、これで経路を判断する。
-- 1人（LINEアカウントごと）1行。新しくタップすると上書きし、友だち追加で使ったら消す。
CREATE TABLE IF NOT EXISTS friend_add_taps (
  line_user_id    TEXT NOT NULL,
  line_account_id TEXT NOT NULL DEFAULT '',
  ref_code        TEXT NOT NULL,
  tapped_at       TEXT NOT NULL,
  PRIMARY KEY (line_user_id, line_account_id)
);

-- 1 のとき、追加直後に送るテンプレートを「新しく友だちになった人」だけに送る。
ALTER TABLE entry_routes ADD COLUMN intro_new_friends_only INTEGER NOT NULL DEFAULT 0;
