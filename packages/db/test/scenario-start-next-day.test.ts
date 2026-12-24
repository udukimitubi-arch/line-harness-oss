import { describe, expect, test } from 'vitest';
import { computeNextDeliveryAt } from '../src/scenario-schedule';

const step = (offset_days: number, delivery_time: string) => ({ delay_minutes: 0, offset_days, offset_minutes: null, delivery_time });
const first = step(0, '20:00');
const at = (d: number, h: number) => new Date(2026, 11, d, h, 0, 0, 0);
const dh = (x: Date) => [x.getDate(), x.getHours(), x.getMinutes()];

describe('開始時に最初の配信時刻を過ぎていたら翌日から（Lステップの開始ルール）', () => {
  const sc = { delivery_mode: 'absolute_time' as const, start_next_day_if_past: 1, first_step: first };
  test('20:00 より前に開始 → 当日 20:00', () => {
    const t = at(24, 19);
    expect(dh(computeNextDeliveryAt(sc, first, { enrolledAt: t, previousDeliveredAt: t, now: t }))).toEqual([24, 20, 0]);
  });
  test('20:00 を過ぎて開始 → 翌日 20:00、2通目は翌々日 20:00', () => {
    const t = at(24, 21);
    expect(dh(computeNextDeliveryAt(sc, first, { enrolledAt: t, previousDeliveredAt: t, now: t }))).toEqual([25, 20, 0]);
    expect(dh(computeNextDeliveryAt(sc, step(1, '20:00'), { enrolledAt: t, previousDeliveredAt: t, now: t }))).toEqual([26, 20, 0]);
  });
  test('設定なしは今まで通り（過ぎていたらすぐ）', () => {
    const t = at(24, 21);
    const r = computeNextDeliveryAt({ delivery_mode: 'absolute_time', first_step: first }, first, { enrolledAt: t, previousDeliveredAt: t, now: t });
    expect(r.getTime()).toBe(t.getTime());
  });
});
