import { layOut } from './layout';
import { dabsOf, decodePath, encodePath, simplify, StrokeBuilder, touches } from './sketch';

const circle = Array.from({ length: 200 }, (_, i) => ({
  x: 280 + Math.cos(i / 30) * 90,
  y: 390 + Math.sin(i / 30) * 90,
  width: 2 + Math.sin(i / 20),
}));

describe('sketches', () => {
  it('stores a stroke compactly and closely', () => {
    const path = encodePath(simplify(circle));
    const points = decodePath(path);
    expect(path.length).toBeLessThan(320);
    for (const point of points) {
      expect(Math.abs(Math.hypot(point.x - 280, point.y - 390) - 90)).toBeLessThan(0.3);
    }
  });

  it('keeps long straight lines, corners and points beyond the edge', () => {
    const corner = [
      { x: -20, y: 5, width: 3 },
      { x: 540, y: 5, width: 3 },
      { x: 540, y: 770, width: 3 },
    ];
    const points = decodePath(encodePath(simplify(corner)));
    for (const { x, y } of corner) expect(points).toContainEqual({ x, y, width: 3 });
    expect(points.at(-1)).toEqual(corner[2]);
  });

  it('keeps a single tap as a dot', () => {
    const sketch = new StrokeBuilder({ x: 10, y: 20, width: 3 }).finish(0, 1);
    expect(dabsOf(sketch)).toEqual([{ x: 10, y: 20, width: 3 }]);
  });

  it('ends a stroke where the pen was lifted', () => {
    const stroke = new StrokeBuilder({ x: 0, y: 0, width: 2 });
    stroke.add({ x: 10, y: 0, width: 2 });
    stroke.add({ x: 10, y: 10, width: 2 });
    expect(dabsOf(stroke.finish(0, 0)).at(-1)).toEqual({ x: 10, y: 10, width: 2 });
  });

  it('erases strokes that a quick rub crosses', () => {
    const sketch = {
      page: 0,
      ink: 0,
      path: encodePath([
        { x: 100, y: 0, width: 2 },
        { x: 100, y: 300, width: 2 },
      ]),
    };
    expect(touches(sketch, { x: 0, y: 150 }, { x: 200, y: 150 }, 9)).toBe(true);
    expect(touches(sketch, { x: 0, y: 150 }, { x: 80, y: 150 }, 9)).toBe(false);
  });

  it('keeps pages that were drawn on', () => {
    expect(layOut('2026-12-26', '', undefined, [{ page: 2, ink: 0, path: '' }]).pages).toBe(3);
  });
});
