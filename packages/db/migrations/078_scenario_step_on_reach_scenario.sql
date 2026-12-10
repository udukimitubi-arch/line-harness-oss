-- シナリオのステップに到達したとき、別のシナリオも開始する（Lステップの「シナリオ操作」アクションに相当）。
ALTER TABLE scenario_steps ADD COLUMN on_reach_scenario_id TEXT REFERENCES scenarios(id) ON DELETE SET NULL;
