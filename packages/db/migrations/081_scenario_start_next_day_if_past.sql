-- 時刻指定シナリオで「開始したとき最初の配信時刻を過ぎていたら、翌日から始める」設定（Lステップの開始ルール相当）。
-- 列を足すだけ（既存のシナリオは 0 のまま＝今まで通り、過ぎた配信はすぐ送る）。
ALTER TABLE scenarios ADD COLUMN start_next_day_if_past INTEGER NOT NULL DEFAULT 0;
