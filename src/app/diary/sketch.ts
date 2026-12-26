/** Freehand drawing: strokes of ink on a page, stored as what the pen did rather than as pixels. */
export interface Sketch {
  /** Page within the day's entry. */
  page: number;
  /** Position in the theme's inks, so a drawing suits whichever paper it is on. */
  ink: number;
  /** Encoded points, see encodePath. */
  path: string;
  /** Part of a picture the diary drew itself. */
  byDiary?: true;
}

/** A place the nib passed, and how broad the line is there. */
export interface Dab {
  x: number;
  y: number;
  width: number;
}

export const NIBS = [
  { name: 'Fine', width: 1.5 },
  { name: 'Medium', width: 3 },
  { name: 'Broad', width: 6.5 },
];

const STEPS = 8;
const WIDTH_STEPS = 16;
const TOLERANCE = 0.18;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Drops points that a straight line between their neighbours already covers. */
export function simplify(dabs: Dab[]): Dab[] {
  if (dabs.length < 3) return dabs;
  const keep = new Uint8Array(dabs.length);
  keep[0] = keep[dabs.length - 1] = 1;
  const ranges = [[0, dabs.length - 1]];
  while (ranges.length) {
    const [first, last] = ranges.pop()!;
    const a = dabs[first];
    const b = dabs[last];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const square = dx * dx + dy * dy;
    let worst = TOLERANCE;
    let split = 0;
    for (let i = first + 1; i < last; i++) {
      const p = dabs[i];
      const t = square ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / square, 0, 1) : 0;
      const off = Math.max(
        Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t),
        Math.abs(p.width - a.width - (b.width - a.width) * t) * 0.6,
      );
      if (off > worst) {
        worst = off;
        split = i;
      }
    }
    if (split) {
      keep[split] = 1;
      ranges.push([first, split], [split, last]);
    }
  }
  return dabs.filter((_, i) => keep[i]);
}

/** Packs points into three bytes each: the step from the previous point, and the width. */
export function encodePath(dabs: Dab[]): string {
  const bytes: number[] = [];
  const width = (dab: Dab) => clamp(Math.round(dab.width * WIDTH_STEPS), 1, 255);
  let x = Math.round(dabs[0].x * STEPS);
  let y = Math.round(dabs[0].y * STEPS);
  bytes.push(x & 255, (x >> 8) & 255, y & 255, (y >> 8) & 255, width(dabs[0]));
  for (const dab of dabs.slice(1)) {
    const toX = Math.round(dab.x * STEPS);
    const toY = Math.round(dab.y * STEPS);
    const parts = Math.max(1, Math.ceil(Math.max(Math.abs(toX - x), Math.abs(toY - y)) / 127));
    const [fromX, fromY] = [x, y];
    for (let part = 1; part <= parts; part++) {
      const nextX = Math.trunc(fromX + ((toX - fromX) * part) / parts);
      const nextY = Math.trunc(fromY + ((toY - fromY) * part) / parts);
      bytes.push((nextX - x) & 255, (nextY - y) & 255, width(dab));
      x = nextX;
      y = nextY;
    }
  }
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const decoded = new WeakMap<Sketch, Dab[]>();

export function dabsOf(sketch: Sketch): Dab[] {
  let dabs = decoded.get(sketch);
  if (!dabs) decoded.set(sketch, (dabs = decodePath(sketch.path)));
  return dabs;
}

export function decodePath(path: string): Dab[] {
  const binary = atob(path);
  const byte = (i: number) => binary.charCodeAt(i);
  const word = (i: number) => ((byte(i) | (byte(i + 1) << 8)) << 16) >> 16;
  if (binary.length < 5) return [];
  let x = word(0);
  let y = word(2);
  const dabs = [{ x: x / STEPS, y: y / STEPS, width: byte(4) / WIDTH_STEPS }];
  for (let i = 5; i + 2 < binary.length; i += 3) {
    x += (byte(i) << 24) >> 24;
    y += (byte(i + 1) << 24) >> 24;
    dabs.push({ x: x / STEPS, y: y / STEPS, width: byte(i + 2) / WIDTH_STEPS });
  }
  return dabs;
}

export function drawDabs(ctx: CanvasRenderingContext2D, dabs: Dab[], colour: string) {
  if (!dabs.length) return;
  if (dabs.length === 1) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(dabs[0].x, dabs[0].y, dabs[0].width / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const batch = new Map<number, Path2D>();
  for (let i = 1; i < dabs.length; i++) {
    const width = Math.max(1, Math.round((dabs[i - 1].width + dabs[i].width) * 4)) / 8;
    let path = batch.get(width);
    if (!path) batch.set(width, (path = new Path2D()));
    path.moveTo(dabs[i - 1].x, dabs[i - 1].y);
    path.lineTo(dabs[i].x, dabs[i].y);
  }
  ctx.strokeStyle = colour;
  ctx.lineCap = 'round';
  for (const [width, path] of batch) {
    ctx.lineWidth = width;
    ctx.stroke(path);
  }
}

/** Whether rubbing from one point to another touches a stroke. */
export function touches(
  sketch: Sketch,
  from: { x: number; y: number },
  to: { x: number; y: number },
  radius: number,
): boolean {
  const dabs = dabsOf(sketch);
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / radius));
  for (let step = 0; step <= steps; step++) {
    const x = from.x + ((to.x - from.x) * step) / steps;
    const y = from.y + ((to.y - from.y) * step) / steps;
    for (let i = 0; i < dabs.length; i++) {
      const a = dabs[Math.max(0, i - 1)];
      const b = dabs[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const square = dx * dx + dy * dy;
      const t = square ? clamp(((x - a.x) * dx + (y - a.y) * dy) / square, 0, 1) : 0;
      if (Math.hypot(x - a.x - dx * t, y - a.y - dy * t) < radius + b.width / 2) return true;
    }
  }
  return false;
}

/** Turns pointer positions into a smooth line while it is being drawn. */
export class StrokeBuilder {
  readonly dabs: Dab[] = [];
  private previous: Dab;
  private middle: Dab;

  constructor(start: Dab) {
    this.previous = this.middle = start;
    this.dabs.push(start);
  }

  add(next: Dab) {
    if (Math.hypot(next.x - this.previous.x, next.y - this.previous.y) < 0.6) return;
    const { previous: corner, middle: from } = this;
    const to = {
      x: (corner.x + next.x) / 2,
      y: (corner.y + next.y) / 2,
      width: (corner.width + next.width) / 2,
    };
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 2));
    for (let step = 1; step <= steps; step++) {
      const t = step / steps;
      const u = 1 - t;
      const bend = (a: number, b: number, c: number) => u * u * a + 2 * u * t * b + t * t * c;
      this.dabs.push({
        x: bend(from.x, corner.x, to.x),
        y: bend(from.y, corner.y, to.y),
        width: bend(from.width, corner.width, to.width),
      });
    }
    this.previous = next;
    this.middle = to;
  }

  finish(page: number, ink: number): Sketch {
    if (this.previous !== this.dabs[0]) this.dabs.push(this.previous);
    return { page, ink, path: encodePath(simplify(this.dabs)) };
  }
}

/** Adds strokes from a restored copy that are not on the page already. */
export function mergeSketches(current: Sketch[], restored: Sketch[]): Sketch[] {
  const id = (sketch: Sketch) => `${sketch.page}/${sketch.ink}/${sketch.path}`;
  const known = new Set(current.map(id));
  const missing = restored.filter((sketch) => !known.has(id(sketch)));
  return missing.length ? [...current, ...missing] : current;
}
