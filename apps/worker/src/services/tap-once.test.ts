import { describe, expect, it } from 'vitest';
import { buildMessage } from './step-delivery.js';
import { parseTapOnceData, stampTapOnceKey } from './tap-once.js';

const flex = (d1: string, d2: string) => JSON.stringify({
  type: 'bubble',
  footer: { type: 'box', layout: 'vertical', contents: [
    { type: 'box', layout: 'vertical', action: { type: 'postback', data: d1 }, contents: [{ type: 'text', text: 'A' }] },
    { type: 'button', action: { type: 'postback', label: 'B', data: d2 } },
  ] },
});

function datas(msg: unknown): string[] {
  const out: string[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === 'object') {
      const o = n as Record<string, unknown>;
      const a = o.action as Record<string, unknown> | undefined;
      if (a?.type === 'postback') out.push(a.data as string);
      Object.values(o).forEach(walk);
    }
  };
  walk(msg);
  return out;
}

describe('tap once per message', () => {
  it('gives every once: button of one message the same key, and a new key to the next message', () => {
    const c = flex('once:greet26_sora', 'once:greet26_ouchi');
    const m1 = datas(buildMessage('flex', c));
    const m2 = datas(buildMessage('flex', c));
    const k1 = m1.map((d) => parseTapOnceData(d)!.key);
    expect(k1[0]).toBe(k1[1]);
    expect(parseTapOnceData(m2[0])!.key).not.toBe(k1[0]);
    expect(m1.map((d) => parseTapOnceData(d)!.data)).toEqual(['greet26_sora', 'greet26_ouchi']);
  });

  it('leaves ordinary postbacks alone', () => {
    const m = datas(buildMessage('flex', flex('rm_main_b1', 'once:x')));
    expect(m[0]).toBe('rm_main_b1');
    expect(parseTapOnceData('rm_main_b1')).toBeNull();
  });

  it('does not stamp twice', () => {
    const c = JSON.parse(flex('once:a', 'once:b'));
    stampTapOnceKey(c); const first = datas(c);
    stampTapOnceKey(c); expect(datas(c)).toEqual(first);
  });

  it('an unstamped once: button still works without the limit', () => {
    expect(parseTapOnceData('once:greet26_sora')).toEqual({ key: null, data: 'greet26_sora' });
  });
});
