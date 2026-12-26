import { doodle, THINGS } from './doodles';
import { compose, PictureKind, Plan, readPlan, request, weekOf, wrap } from './illustrate';
import { PAGE_H, PAGE_W } from './layout';
import { dabsOf } from './sketch';

const days = Array.from({ length: 10 }, (_, i) => ({
  date: `2026-12-${String(i + 1).padStart(2, '0')}`,
  text: i === 6 ? ' ' : `entry ${i + 1}`,
}));

describe('pictures by the diary', () => {
  it('can draw everything it offers the model, inside the box', () => {
    const box = { x: 100, y: 50, width: 80, height: 60 };
    for (const thing of THINGS) {
      for (const pick of [0, 0.5, 0.99]) {
        const dabs = doodle(thing, box, 2, () => pick).flat();
        expect(dabs.length, thing).toBeGreaterThan(1);
        for (const { x, y } of dabs) {
          expect(x >= 99.9 && x <= 180.1 && y >= 49.9 && y <= 110.1, thing).toBe(true);
        }
      }
    }
  });

  it('looks back on the written days of one week', () => {
    expect(weekOf(days, '2026-12-09').map(({ date }) => date.slice(8))).toEqual([
      '03',
      '04',
      '05',
      '06',
      '08',
      '09',
    ]);
    const { format, messages } = request('week', days, '2026-12-09');
    expect(JSON.stringify(format)).toContain('"minItems":6,"maxItems":6');
    expect(messages[1].content).not.toMatch(/entry (1|2|10)\b/);
  });

  it('reads only what it can draw and write', () => {
    const answer = {
      title: 'A  day \u{1F600}',
      pictures: [
        { things: ['cat', 'spaceship', 'cat', 'sun', 'tree'], caption: 'Hi\nthere' },
        { things: 'cat' },
        null,
      ],
    };
    expect(readPlan(JSON.stringify(answer))).toEqual({
      title: 'A day',
      pictures: [
        { things: ['cat', 'sun'], caption: 'Hi there' },
        { things: [], caption: '' },
        { things: [], caption: '' },
      ],
    });
    for (const bad of ['', '{"title":"cut o', 'null', '[]', '{"pictures":[]}']) {
      expect(readPlan(bad)).toBeNull();
    }
  });

  it('keeps every kind of picture on the page', () => {
    const caption = 'a caption that goes on for much longer than it was ever asked to '.repeat(2);
    const plan: Plan = {
      title: 'A title that is far too long for one line of the page',
      pictures: Array.from({ length: 7 }, () => ({ things: ['cat', 'house'], caption })),
    };
    for (const kind of ['sketch', 'story', 'week'] as PictureKind[]) {
      const sketches = compose(kind, plan, 2, kind === 'sketch' ? 545 : 36, days.slice(0, 7));
      expect(sketches.length).toBeGreaterThan(20);
      for (const sketch of sketches) {
        expect(sketch.page).toBe(2);
        for (const { x, y } of dabsOf(sketch)) {
          expect(x > 40 && x < PAGE_W - 5 && y > 10 && y < PAGE_H - 5, `${kind} ${x},${y}`).toBe(
            true,
          );
        }
      }
    }
  });

  it('shortens captions that do not fit', () => {
    const lines = wrap('one two three four five six seven eight nine ten', 90, 0.0215, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1].endsWith('…')).toBe(true);
  });
});
