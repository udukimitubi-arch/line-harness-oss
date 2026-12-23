import { describe, expect, it } from 'vitest';
import { matchConditions } from './event-bus.js';

const payload = { friendId: 'f1', eventData: { text: 'greet26_sora' } };

describe('automation tag conditions', () => {
  it('exclude_tag_ids: skips a friend who already has one of the tags', () => {
    const cond = { keyword_exact: 'greet26_sora', exclude_tag_ids: ['t-sora', 't-ouchi'] };
    expect(matchConditions(cond, payload, 'postback_received', new Set())).toBe(true);
    expect(matchConditions(cond, payload, 'postback_received', new Set(['t-ouchi']))).toBe(false);
  });

  it('require_any_tag_ids: runs only for a friend who has one of the tags', () => {
    const cond = { keyword_exact: 'greet26_sora', require_any_tag_ids: ['t-sora', 't-ouchi'] };
    expect(matchConditions(cond, payload, 'postback_received', new Set())).toBe(false);
    expect(matchConditions(cond, payload, 'postback_received', new Set(['t-sora']))).toBe(true);
  });

  it('keeps the keyword check', () => {
    const cond = { keyword_exact: 'greet26_ouchi', exclude_tag_ids: ['t-sora'] };
    expect(matchConditions(cond, payload, 'postback_received', new Set())).toBe(false);
  });

  it('without tag conditions behaves as before', () => {
    expect(matchConditions({ keyword_exact: 'greet26_sora' }, payload, 'postback_received')).toBe(true);
  });
});
