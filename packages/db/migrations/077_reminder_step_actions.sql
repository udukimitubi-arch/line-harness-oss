-- Migration 077: リマインダの各段で、配信したあとにタグを付ける／シナリオを始める
--
-- 既存の行は変えない。列を2つ足すだけ（NULL なら今までどおり何もしない）。
ALTER TABLE reminder_steps ADD COLUMN on_deliver_tag_id TEXT;
ALTER TABLE reminder_steps ADD COLUMN on_deliver_scenario_id TEXT;
