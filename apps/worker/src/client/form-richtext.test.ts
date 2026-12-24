import { describe, expect, test } from 'vitest';
import { formRichText } from './form.js';
describe('formRichText', () => {
  test('改行を<br>に、URLをリンクにする', () => {
    const h = formRichText('利用規約\nこちら\n\nhttps://drive.google.com/file/d/abc/view?usp=sharing');
    expect(h).toContain('利用規約<br>こちら<br><br>');
    expect(h).toContain('<a class="form-link" href="https://drive.google.com/file/d/abc/view?usp=sharing"');
  });
  test('HTMLはエスケープする', () => {
    expect(formRichText('<b>x</b>')).toBe('&lt;b&gt;x&lt;/b&gt;');
  });
});
