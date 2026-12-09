import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { LineClient } from '@line-crm/line-sdk';
import { sqliteD1 } from '../test-support/sqlite-d1.js';
import { processReminderDeliveries } from './reminder-delivery.js';

vi.mock('./stealth.js', () => ({
  sleep: async () => {},
  jitterDeliveryTime: (date: Date) => date,
  addJitter: (value: number) => value,
}));

const schema = readFileSync(new URL('../../../../packages/db/bootstrap.sql', import.meta.url), 'utf8');

afterEach(() => {
  vi.restoreAllMocks();
});

function setup() {
  const { db, sqlite } = sqliteD1();
  sqlite.exec(schema);
  vi.spyOn(LineClient.prototype, 'request').mockImplementation(async () => ({ data: {}, headers: new Headers() }));
  sqlite.prepare('INSERT INTO friends(id,line_user_id,display_name) VALUES(?,?,?)').run('friend-1', 'line-friend-1', 'テスト太郎');
  sqlite.exec("INSERT INTO reminders(id,name) VALUES('rem-1','テスト')");
  sqlite.exec("INSERT INTO tags(id,name) VALUES('tag-1','配信済み')");
  sqlite.exec("INSERT INTO scenarios(id,name,trigger_type,is_active) VALUES('sc-1','アフター','manual',1)");
  sqlite.exec("INSERT INTO friend_reminders(id,friend_id,reminder_id,target_date) VALUES('fr-1','friend-1','rem-1','2020-01-01T01:00:00.000Z')");
  return { db, sqlite };
}

describe('reminder step actions', () => {
  it('配信したあとに、タグを付けてシナリオを始める', async () => {
    const { db, sqlite } = setup();
    sqlite.exec(`INSERT INTO reminder_steps(id,reminder_id,offset_minutes,message_type,message_content,on_deliver_tag_id,on_deliver_scenario_id)
      VALUES('step-1','rem-1',-60,'text','こんにちは','tag-1','sc-1')`);
    await processReminderDeliveries(db, new LineClient('synthetic-token'));
    const tags = sqlite.prepare("SELECT tag_id FROM friend_tags WHERE friend_id='friend-1'").all();
    expect(tags).toEqual([{ tag_id: 'tag-1' }]);
    const enrolled = sqlite.prepare("SELECT scenario_id FROM friend_scenarios WHERE friend_id='friend-1'").all();
    expect(enrolled).toEqual([{ scenario_id: 'sc-1' }]);
  });

  it('設定がなければ、今までどおり何もしない', async () => {
    const { db, sqlite } = setup();
    sqlite.exec(`INSERT INTO reminder_steps(id,reminder_id,offset_minutes,message_type,message_content)
      VALUES('step-1','rem-1',-60,'text','こんにちは')`);
    await processReminderDeliveries(db, new LineClient('synthetic-token'));
    expect(sqlite.prepare("SELECT COUNT(*) n FROM friend_tags").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) n FROM friend_scenarios").get()).toEqual({ n: 0 });
  });
});
