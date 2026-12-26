import { DOODLES } from './doodles.data';
import type { Dab } from './sketch';

type Point = [number, number];

const oval = (cx: number, cy: number, rx: number, ry: number): Point[] =>
  Array.from({ length: 19 }, (_, i) => {
    const angle = -Math.PI / 2 + (i / 17.5) * Math.PI * 2;
    return [cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry];
  });

const person = (x: number, mirror = 1): Point[][] => {
  const at = (...points: Point[]): Point[] => points.map(([dx, y]) => [x + dx * mirror, y]);
  return [
    oval(x, 42, 30, 34),
    at([-11, 36], [-10, 41]),
    at([11, 36], [11, 41]),
    at([-13, 53], [-5, 60], [6, 60], [14, 52]),
    at([1, 77], [-2, 120], [0, 165]),
    at([-46, 136], [-22, 112], [0, 98], [26, 92], [50, 66]),
    at([-32, 250], [-20, 210], [0, 165], [18, 208], [34, 249]),
  ];
};

/** Things a diary is full of that the collection lacks. */
const OWN: Record<string, Point[][]> = {
  person: person(80),
  friends: [...person(60), ...person(190, -1)],
  heart: [
    Array.from({ length: 33 }, (_, i): Point => {
      const t = (i / 32) * Math.PI * 2;
      const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
      return [100 + 6 * 16 * Math.sin(t) ** 3, 90 - 6 * y];
    }),
  ],
};

export const THINGS = [...Object.keys(OWN), ...Object.keys(DOODLES)];

function unpack(packed: string): Point[][] {
  const bytes = Uint8Array.from(atob(packed), (character) => character.charCodeAt(0));
  const strokes: Point[][] = [];
  for (let i = 0; i < bytes.length;) {
    const stroke: Point[] = [];
    for (let left = bytes[i++]; left > 0; left--, i += 2) stroke.push([bytes[i], bytes[i + 1]]);
    strokes.push(stroke);
  }
  return strokes;
}

/** Rounds off gentle bends, but keeps the corners of a roof or a box. */
function soften(points: Point[]): Point[] {
  let current = points;
  for (let round = 0; round < 2; round++) {
    const next: Point[] = [current[0]];
    for (let i = 1; i < current.length - 1; i++) {
      const [a, b, c] = [current[i - 1], current[i], current[i + 1]];
      const turn = Math.abs(
        Math.atan2(
          (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]),
          (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]),
        ),
      );
      if (turn > 1.05) next.push(b);
      else {
        next.push([b[0] + (a[0] - b[0]) / 4, b[1] + (a[1] - b[1]) / 4]);
        next.push([b[0] + (c[0] - b[0]) / 4, b[1] + (c[1] - b[1]) / 4]);
      }
    }
    if (current.length > 1) next.push(current[current.length - 1]);
    current = next;
  }
  return current;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The strokes of one drawing of a thing, standing on the bottom of the box or hanging halfway. */
export function doodle(
  thing: string,
  box: Box,
  nib: number,
  random = Math.random,
  rest = 1,
): Dab[][] {
  const options = Object.hasOwn(DOODLES, thing) ? DOODLES[thing].split(' ') : [];
  const strokes = options.length
    ? unpack(options[Math.floor(random() * options.length)])
    : (OWN[thing] ?? []);
  const all = strokes.flat();
  if (!all.length) return [];
  const xs = all.map(([x]) => x);
  const ys = all.map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const width = Math.max(1, Math.max(...xs) - left);
  const height = Math.max(1, Math.max(...ys) - top);
  const scale = Math.min(box.width / width, box.height / height);
  const x = box.x + (box.width - width * scale) / 2;
  const y = box.y + (box.height - height * scale) * rest;
  return strokes.map((stroke) =>
    soften(stroke).map(([px, py]) => ({
      x: x + (px - left) * scale,
      y: y + (py - top) * scale,
      width: nib,
    })),
  );
}
