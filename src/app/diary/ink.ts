import type { Glyph } from './layout';

const NIB_ANGLE = Math.PI / 4;
const FALLBACK_FONT = '"Segoe Print", "Bradley Hand", "Nirmala UI", "Noto Sans", cursive';

/** The diary's own hand stands more upright than its owner's. */
const REPLY_SLANT = 0.24;

/** A character placed on the page, as the exact path the pen follows. */
export interface Trace {
  strokes: { points: number[]; lengths: number[]; length: number }[];
  length: number;
}

/**
 * Slow drift of the writing hand. Because it depends on the place on the page, no two letters
 * come out the same, yet neighbouring letters still join up.
 */
function drift(x: number, y: number, seed: number): [number, number] {
  const a = seed * 1.7 + y * 0.83;
  return [
    Math.sin(x * 0.09 + a) * 0.55 +
      Math.sin(x * 0.031 + a * 2.1) * 0.7 +
      Math.sin(y * 0.4 + x * 0.17) * 0.3,
    Math.sin(x * 0.021 + a * 1.3) * 1.3 +
      Math.sin(x * 0.11 + a * 0.7) * 0.5 +
      Math.sin(x * 0.27 + a) * 0.25,
  ];
}

export function traceOf(glyph: Glyph, seed: number): Trace {
  const trace: Trace = { strokes: [], length: 0 };
  const slant = glyph.reply ? REPLY_SLANT * glyph.scale : 0;
  for (const source of glyph.shape?.strokes ?? []) {
    const points: number[] = [];
    const lengths = [0];
    for (let i = 0; i < source.length; i += 2) {
      const x = glyph.x + source[i] * glyph.scale - source[i + 1] * slant;
      const y = glyph.y - source[i + 1] * glyph.scale;
      // Drift follows the line of writing, not the height within a letter.
      const [dx, dy] = drift(x, glyph.y, seed);
      points.push(x + dx, y + dy);
      if (i) {
        lengths.push(
          lengths[lengths.length - 1] +
            Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]),
        );
      }
    }
    const length = lengths[lengths.length - 1];
    trace.strokes.push({ points, lengths, length });
    trace.length += length;
  }
  return trace;
}

function widthAt(stroke: Trace['strokes'][number], i: number, scale: number): number {
  const { points, lengths, length } = stroke;
  const angle = Math.atan2(points[i + 1] - points[i - 1], points[i] - points[i - 2]);
  const along = lengths[i / 2];
  const taper = Math.min(1, 0.68 + Math.min(along, length - along) * 0.09);
  const nib = 0.82 + 0.42 * Math.abs(Math.sin(angle + NIB_ANGLE));
  return Math.round(1.42 * (scale / 0.0285) * nib * taper * 12) / 12;
}

type Batch = Map<number, Path2D>;

/** Adds a stroke, or the start of it up to a distance. */
function addStroke(batch: Batch, stroke: Trace['strokes'][number], scale: number, upTo = Infinity) {
  const { points, lengths } = stroke;
  for (let i = 2; i < points.length && lengths[i / 2 - 1] < upTo; i += 2) {
    const width = widthAt(stroke, i, scale);
    let path = batch.get(width);
    if (!path) batch.set(width, (path = new Path2D()));
    path.moveTo(points[i - 2], points[i - 1]);
    if (lengths[i / 2] > upTo) path.lineTo(...pointAt(stroke, upTo));
    else path.lineTo(points[i], points[i + 1]);
  }
}

function strokeBatch(ctx: CanvasRenderingContext2D, batch: Batch, colour: string | CanvasGradient) {
  ctx.strokeStyle = colour;
  ctx.lineCap = 'round';
  for (const [width, path] of batch) {
    ctx.lineWidth = width;
    ctx.stroke(path);
  }
}

/** Draws finished writing. */
export function drawInk(
  ctx: CanvasRenderingContext2D,
  glyphs: Iterable<Glyph>,
  seed: number,
  colour: string | CanvasGradient,
) {
  const batch: Batch = new Map();
  for (const glyph of glyphs) {
    if (!glyph.shape) drawFallback(ctx, glyph, 1, colour);
    else for (const stroke of traceOf(glyph, seed).strokes) addStroke(batch, stroke, glyph.scale);
  }
  strokeBatch(ctx, batch, colour);
}

/** Draws a character as far as the pen has got with it. */
export function drawPartial(
  ctx: CanvasRenderingContext2D,
  glyph: Glyph,
  trace: Trace,
  strokeIndex: number,
  distance: number,
  colour: string,
) {
  if (!glyph.shape) {
    drawFallback(ctx, glyph, distance, colour);
    return;
  }
  const batch: Batch = new Map();
  for (let i = 0; i < strokeIndex; i++) addStroke(batch, trace.strokes[i], glyph.scale);
  const stroke = trace.strokes[strokeIndex];
  if (stroke && distance > 0) addStroke(batch, stroke, glyph.scale, distance);
  strokeBatch(ctx, batch, colour);
}

/** The area a character can touch: left, top, right, bottom. */
export function boundsOf(glyph: Glyph, trace: Trace): [number, number, number, number] {
  const box: [number, number, number, number] = [
    glyph.x - 6,
    glyph.y - 32,
    glyph.x + glyph.width + 6,
    glyph.y + 20,
  ];
  for (const { points } of trace.strokes) {
    for (let i = 0; i < points.length; i += 2) {
      box[0] = Math.min(box[0], points[i] - 4);
      box[1] = Math.min(box[1], points[i + 1] - 4);
      box[2] = Math.max(box[2], points[i] + 4);
      box[3] = Math.max(box[3], points[i + 1] + 4);
    }
  }
  return box;
}

/** Point on a stroke at a distance from its start. */
export function pointAt(stroke: Trace['strokes'][number], distance: number): [number, number] {
  const { points, lengths } = stroke;
  let i = 1;
  while (i < lengths.length - 1 && lengths[i] < distance) i++;
  const span = lengths[i] - lengths[i - 1] || 1;
  const t = Math.max(0, Math.min(1, (distance - lengths[i - 1]) / span));
  const at = i * 2;
  return [
    points[at - 2] + (points[at] - points[at - 2]) * t,
    points[at - 1] + (points[at + 1] - points[at - 1]) * t,
  ];
}

/** How sharply a stroke bends at a distance: 1 when straight, towards 0 at a sharp corner. */
export function easeThrough(stroke: Trace['strokes'][number], distance: number): number {
  const [ax, ay] = pointAt(stroke, Math.max(0, distance - 2.5));
  const [bx, by] = pointAt(stroke, distance);
  const [cx, cy] = pointAt(stroke, Math.min(stroke.length, distance + 2.5));
  const turn = Math.abs(
    Math.atan2(
      (bx - ax) * (cy - by) - (by - ay) * (cx - bx),
      (bx - ax) * (cx - bx) + (by - ay) * (cy - by),
    ),
  );
  return 1 - turn / Math.PI;
}

/** Characters the hand has no strokes for are revealed from left to right instead. */
function drawFallback(
  ctx: CanvasRenderingContext2D,
  glyph: Glyph,
  progress: number,
  colour: string | CanvasGradient,
) {
  ctx.save();
  ctx.beginPath();
  const width = progress >= 1 ? glyph.width + 8 : glyph.width * progress + 4;
  ctx.rect(glyph.x - 4, glyph.y - 30, width, 48);
  ctx.clip();
  ctx.fillStyle = colour;
  ctx.font = `${600 * glyph.scale}px ${FALLBACK_FONT}`;
  ctx.fillText(glyph.cluster, glyph.x, glyph.y);
  ctx.restore();
}

let measuring: CanvasRenderingContext2D | null | undefined;

export function measureFallback(cluster: string): number {
  measuring ??= document.createElement('canvas').getContext('2d');
  if (!measuring) return 620;
  measuring.font = `600px ${FALLBACK_FONT}`;
  return measuring.measureText(cluster).width + 30;
}
