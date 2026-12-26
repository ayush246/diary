import { shapeOf } from './hand';
import { drawInk } from './ink';
import { Glyph, PAGE_H, PAGE_W } from './layout';

/** How far the cover stands out beyond the pages. */
export const OVERHANG = 12;
export const COVER_W = PAGE_W + OVERHANG;
export const COVER_H = PAGE_H + OVERHANG * 2;

export type Paint = string | CanvasGradient;
type Ctx = CanvasRenderingContext2D;

/** Repeatable random numbers, so a texture looks the same every time it is painted. */
export function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function createCanvas(width: number, height: number): [HTMLCanvasElement, Ctx] {
  const element = document.createElement('canvas');
  element.width = Math.max(1, Math.round(width));
  element.height = Math.max(1, Math.round(height));
  return [element, element.getContext('2d')!];
}

let grain: HTMLCanvasElement | undefined;

function grainTile(): HTMLCanvasElement {
  if (grain) return grain;
  const [element, ctx] = createCanvas(256, 256);
  const image = ctx.createImageData(256, 256);
  const next = random(7);
  for (let i = 0; i < image.data.length; i += 4) {
    const tone = next() < 0.5 ? 0 : 255;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = tone;
    image.data[i + 3] = next() ** 3 * 26;
  }
  ctx.putImageData(image, 0, 0);
  return (grain = element);
}

export function addGrain(ctx: Ctx, strength: number, zoom: number) {
  ctx.save();
  ctx.globalAlpha = strength;
  ctx.fillStyle = ctx.createPattern(grainTile(), 'repeat')!;
  ctx.scale(zoom, zoom);
  ctx.fillRect(0, 0, COVER_W / zoom, COVER_H / zoom);
  ctx.restore();
}

/** A gradient from corner to corner of the cover. */
export function sheen(ctx: Ctx, ...colours: string[]): CanvasGradient {
  const gradient = ctx.createLinearGradient(0, 0, COVER_W, COVER_H);
  colours.forEach((colour, i) => gradient.addColorStop(i / (colours.length - 1), colour));
  return gradient;
}

/** Pebbled hide: small overlapping dimples, lit from the top left. */
export function addPebbles(ctx: Ctx, light: string, dark: string) {
  const next = random(3);
  ctx.lineWidth = 0.9;
  for (let i = 0; i < 9000; i++) {
    const x = next() * COVER_W;
    const y = next() * COVER_H;
    const r = 1.6 + next() * 2.6;
    const start = next() * 1.2;
    ctx.strokeStyle = i % 2 ? dark : light;
    ctx.beginPath();
    ctx.arc(x, y, r, start + (i % 2 ? 0 : Math.PI), start + (i % 2 ? 2 : Math.PI + 2));
    ctx.stroke();
  }
}

/** Threads crossing over and under. */
export function addWeave(ctx: Ctx, light: string, dark: string, pitch = 3) {
  const next = random(17);
  ctx.lineWidth = pitch * 0.42;
  for (const [across, colour] of [
    [true, dark],
    [false, light],
  ] as const) {
    ctx.strokeStyle = colour;
    const length = across ? COVER_H : COVER_W;
    for (let at = 0; at < length; at += pitch) {
      ctx.globalAlpha = 0.45 + next() * 0.55;
      ctx.beginPath();
      const wobble = next() * pitch * 0.5;
      if (across) {
        ctx.moveTo(0, at + wobble);
        ctx.lineTo(COVER_W, at + next() * pitch * 0.5);
      } else {
        ctx.moveTo(at + wobble, 0);
        ctx.lineTo(at + next() * pitch * 0.5, COVER_H);
      }
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

/** The groove beside the spine where the cover folds, and the rounding at its edges. */
export function addBinding(ctx: Ctx, strength = 1) {
  const hinge = ctx.createLinearGradient(0, 0, 54, 0);
  hinge.addColorStop(0, `rgba(0, 0, 0, ${0.5 * strength})`);
  hinge.addColorStop(0.35, `rgba(255, 255, 255, ${0.09 * strength})`);
  hinge.addColorStop(0.62, `rgba(0, 0, 0, ${0.42 * strength})`);
  hinge.addColorStop(0.8, `rgba(255, 255, 255, ${0.1 * strength})`);
  hinge.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = hinge;
  ctx.fillRect(0, 0, 54, COVER_H);
  for (const [x0, y0, x1, y1, colour] of [
    [0, 0, 0, 7, '255, 255, 255, 0.2'],
    [0, COVER_H, 0, COVER_H - 9, '0, 0, 0, 0.4'],
    [COVER_W, 0, COVER_W - 9, 0, '0, 0, 0, 0.34'],
  ] as const) {
    const edge = ctx.createLinearGradient(x0, y0, x1, y1);
    edge.addColorStop(0, `rgba(${colour})`);
    edge.addColorStop(1, `rgba(${colour.replace(/[\d.]+$/, '0')})`);
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, COVER_W, COVER_H);
  }
}

/** Foil is pressed into the cover, so its lower edge catches a shadow. */
export function press(ctx: Ctx, foil: Paint, draw: (colour: Paint) => void) {
  ctx.save();
  ctx.translate(0.8, 1.1);
  draw('rgba(0, 0, 0, 0.45)');
  ctx.restore();
  draw(foil);
}

/** The title in the diary's own handwriting, centred on a point. */
export function letter(
  ctx: Ctx,
  text: string,
  centre: number,
  baseline: number,
  scale: number,
  colour: Paint,
) {
  const shapes = Array.from(text, (cluster) => shapeOf(cluster)!);
  let x = centre - shapes.reduce((sum, shape) => sum + shape.advance * scale, 0) / 2;
  const glyphs: Glyph[] = shapes.map((shape, key) => {
    const width = shape.advance * scale;
    const cluster = text[key];
    const glyph = { key, cluster, page: 0, line: 0, x, y: baseline, width, scale, shape };
    x += width;
    return glyph;
  });
  drawInk(ctx, glyphs, 4, colour);
}

/** A leafy stem with a flower at its tip. Leaves alternate, as on a pressed plant. */
export function sprig(
  ctx: Ctx,
  options: {
    x: number;
    y: number;
    angle: number;
    length: number;
    curl: number;
    stem: Paint;
    leaf: Paint;
    petal: Paint;
    heart: Paint;
    flower: 'daisy' | 'bell' | 'berry';
  },
) {
  const { length, curl } = options;
  let { x, y, angle } = options;
  const steps = 14;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(0.9, length / 85);
  ctx.strokeStyle = options.stem;
  ctx.beginPath();
  ctx.moveTo(x, y);
  const joints: [number, number, number][] = [];
  for (let i = 0; i < steps; i++) {
    angle += curl / steps;
    x += (Math.cos(angle) * length) / steps;
    y += (Math.sin(angle) * length) / steps;
    ctx.lineTo(x, y);
    joints.push([x, y, angle]);
  }
  ctx.stroke();

  ctx.fillStyle = options.leaf;
  joints.slice(1, -3).forEach(([jx, jy, a], i) => {
    const size = length * (0.2 - i * 0.009);
    ctx.save();
    ctx.translate(jx, jy);
    ctx.rotate(a + (i % 2 ? 0.75 : -0.75));
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(size * 0.45, -size * 0.3, size, 0);
    ctx.quadraticCurveTo(size * 0.45, size * 0.3, 0, 0);
    ctx.fill();
    ctx.restore();
  });

  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = options.petal;
  const r = length * 0.15;
  if (options.flower === 'daisy') {
    for (let i = 0; i < 9; i++) {
      ctx.rotate((Math.PI * 2) / 9);
      ctx.beginPath();
      ctx.ellipse(r * 0.72, 0, r * 0.58, r * 0.23, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = options.heart;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.36, 0, Math.PI * 2);
    ctx.fill();
  } else if (options.flower === 'bell') {
    for (const lean of [-0.55, 0, 0.55]) {
      ctx.save();
      ctx.rotate(lean);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(r * 0.3, -r * 0.7, r, -r * 0.5, r * 1.5, -r * 0.2);
      ctx.quadraticCurveTo(r * 1.2, 0, r * 1.5, r * 0.2);
      ctx.bezierCurveTo(r, r * 0.5, r * 0.3, r * 0.7, 0, 0);
      ctx.fill();
      ctx.restore();
    }
  } else {
    for (const [bx, by] of [
      [0, 0],
      [-0.7, 0.75],
      [-0.7, -0.75],
      [-1.5, 0.35],
      [-1.4, -0.5],
    ]) {
      ctx.beginPath();
      ctx.arc(bx * r, by * r, r * 0.36, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}
