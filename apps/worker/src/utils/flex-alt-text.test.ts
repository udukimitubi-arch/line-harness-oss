import { describe, expect, it } from 'vitest';
import { takeFlexAltText } from './flex-alt-text.js';
import { buildMessage } from '../services/step-delivery.js';

const card = (altText?: unknown) => ({
  type: 'carousel',
  ...(altText === undefined ? {} : { altText }),
  contents: [{ type: 'bubble', body: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: '経歴・実績' }] } }],
});

describe('takeFlexAltText', () => {
  it('uses the embedded altText and strips it from the payload', () => {
    const c = card('Rieのプロフィール');
    expect(takeFlexAltText(c)).toBe('Rieのプロフィール');
    expect(c).not.toHaveProperty('altText');
  });
  it('falls back to the first text when missing, blank or not a string', () => {
    for (const v of [undefined, '  ', 3]) {
      const c = card(v);
      expect(takeFlexAltText(c)).toBe('経歴・実績');
      expect(c).not.toHaveProperty('altText');
    }
  });
  it('is applied by buildMessage; an explicit altText wins', () => {
    const m = buildMessage('flex', JSON.stringify(card('Rieのプロフィール'))) as { altText: string; contents: object };
    expect(m.altText).toBe('Rieのプロフィール');
    expect(m.contents).not.toHaveProperty('altText');
    expect((buildMessage('flex', JSON.stringify(card('A')), 'B') as { altText: string }).altText).toBe('B');
  });
});
