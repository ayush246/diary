import { caretAt, layOut, moveCaret, offsetAt, revise, TEXT_RIGHT } from './layout';

const DATE = '2026-12-26';
const words = (count: number) => Array.from({ length: count }, () => 'river').join(' ');
const none = new Set<number>();

describe('layOut', () => {
  it('writes the date above the entry', () => {
    const { glyphs } = layOut(DATE, '');
    expect(glyphs.map((glyph) => glyph.cluster).join('')).toBe('Saturday, 26 December 2026');
    expect(glyphs.every((glyph) => glyph.key < 0)).toBe(true);
  });

  it('keeps words whole and inside the margins', () => {
    const { rows, glyphs, text } = layOut(DATE, words(60));
    expect(rows.length).toBeGreaterThan(2);
    for (const row of rows) expect(text.slice(row.stops[0].offset)).toMatch(/^river/);
    for (const glyph of glyphs) {
      if (glyph.cluster !== ' ') expect(glyph.x + glyph.width).toBeLessThanOrEqual(TEXT_RIGHT);
    }
  });

  it('breaks a word that is longer than a line', () => {
    const { glyphs } = layOut(DATE, 'm'.repeat(300));
    for (const glyph of glyphs) expect(glyph.x + glyph.width).toBeLessThanOrEqual(TEXT_RIGHT);
  });

  it('continues on further pages', () => {
    expect(layOut(DATE, words(900)).pages).toBeGreaterThan(2);
  });

  it('treats an emoji as a single character', () => {
    const { glyphs } = layOut(DATE, 'a👩‍👧b');
    expect(glyphs.filter((glyph) => glyph.key >= 0).map((glyph) => glyph.cluster)).toEqual([
      'a',
      '👩‍👧',
      'b',
    ]);
  });
});

describe('caret', () => {
  it('finds the offset it was placed at', () => {
    const layout = layOut(DATE, words(300) + '\n\nend');
    for (const offset of [0, 7, 400, layout.text.length - 4, layout.text.length]) {
      const { page, x, y } = caretAt(layout, offset);
      expect(offsetAt(layout, page, x, y)).toBe(offset);
    }
  });

  it('moves between lines and stops at the ends', () => {
    const layout = layOut(DATE, 'one\ntwo');
    expect(moveCaret(layout, 1, 'down')).toBeGreaterThan(3);
    expect(moveCaret(layout, 5, 'up')).toBeLessThan(4);
    expect(moveCaret(layout, 2, 'up')).toBe(0);
    expect(moveCaret(layout, 5, 'down')).toBe(7);
    expect(moveCaret(layout, 5, 'home')).toBe(4);
    expect(moveCaret(layout, 1, 'end')).toBe(3);
  });
});

describe('revise', () => {
  const change = (from: string, to: string, pending = none) =>
    revise(layOut(DATE, from), layOut(DATE, to), pending);

  it('writes only the new letters when adding to the end', () => {
    const { pending, disturbed } = change('hel', 'hello');
    expect([...pending]).toEqual([3, 4]);
    expect(disturbed).toBe(false);
  });

  it('moves unwritten letters along with an insertion before them', () => {
    const { pending, disturbed } = change('abc', 'aXbc', new Set([2]));
    expect([...pending]).toEqual([1, 3]);
    expect(disturbed).toBe(true);
  });

  it('removes ink when text is deleted', () => {
    expect(change('hello', 'hell')).toEqual({ pending: new Set(), disturbed: true });
  });

  it('writes a word again when it wraps to the next line', () => {
    let text = '';
    while (layOut(DATE, text + 'm').rows.length === 1) text += text.length % 6 === 5 ? ' ' : 'm';
    const { pending, disturbed } = change(text, text + 'm');
    expect(disturbed).toBe(true);
    expect(Math.min(...pending)).toBe(text.lastIndexOf(' ') + 1);
  });

  it('does not write out a long paste', () => {
    expect(change('', words(400))).toEqual({ pending: new Set(), disturbed: true });
  });
});
