/**
 * Shows a page being destroyed. By the time this runs the page is already gone from the diary;
 * all that is left of it is the picture used here.
 */
import type { DiarySound } from './diary-sound';

export type Way = 'burn' | 'tear' | 'crumple' | 'shred';

/** The page as it lies on the screen, in CSS pixels. */
export interface Sheet {
  image: HTMLCanvasElement;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Scene {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  sheet: Sheet;
  sound: DiarySound;
  /** Calls back for every frame with the time so far, and resolves after a number of seconds. */
  play(seconds: number, draw: (time: number, step: number) => void): Promise<void>;
}

/** Thrown inside a scene to end it early. */
class Over extends Error {}

const LIFT_SECONDS = 0.7;
const TAU = Math.PI * 2;

const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const smooth = (t: number) => {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const spread = (size: number) => (Math.random() - 0.5) * 2 * size;

export async function letGo(way: Way, sheet: Sheet, sound: DiarySound, signal: AbortSignal) {
  if (signal.aborted) return;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.className = 'letting-go';
  canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:500';
  const { innerWidth: width, innerHeight: height } = window;
  const sharpness = Math.min(2, devicePixelRatio || 1);
  canvas.width = width * sharpness;
  canvas.height = height * sharpness;
  const ctx = canvas.getContext('2d')!;
  let over = false;
  const end = () => (over = true);
  signal.addEventListener('abort', end);
  canvas.addEventListener('pointerdown', end);
  document.body.append(canvas);

  const play: Scene['play'] = (seconds, draw) =>
    new Promise((resolve, reject) => {
      let began = 0;
      let before = 0;
      const step = (now: number) => {
        began ||= now;
        const time = (now - began) / 1000;
        if (over || document.hidden) return reject(new Over());
        if (time >= seconds) return resolve();
        ctx.setTransform(sharpness, 0, 0, sharpness, 0, 0);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.clearRect(0, 0, width, height);
        draw(time, Math.min(0.05, before ? (now - before) / 1000 : 1 / 60));
        before = now;
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

  const scene: Scene = { ctx, width, height, sheet, sound, play };
  try {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) await fade(scene);
    else await { burn, tear, crumple, shred }[way](scene);
  } catch (error) {
    if (!(error instanceof Over)) throw error;
  } finally {
    sound.hush();
    signal.removeEventListener('abort', end);
    canvas.remove();
  }
}

const fade = ({ ctx, sheet, play }: Scene) =>
  play(0.8, (time) => {
    ctx.globalAlpha = 1 - smooth(time / 0.8);
    ctx.drawImage(sheet.image, sheet.x, sheet.y, sheet.width, sheet.height);
  });

interface Pose {
  x: number;
  y: number;
  scale: number;
  angle: number;
}

/** Rips the page out of the book and brings it to a place on the screen, given by its middle. */
function lift(scene: Scene, to: Pose): Promise<void> {
  const { ctx, sheet, sound } = scene;
  sound.rip(0.45);
  const x = sheet.x + sheet.width / 2;
  const y = sheet.y + sheet.height / 2;
  return scene.play(LIFT_SECONDS, (time) => {
    const t = smooth(time / LIFT_SECONDS);
    const tug = Math.sin(Math.min(1, time / 0.3) * Math.PI) * 0.025;
    ctx.translate(mix(x, to.x, t), mix(y, to.y, t));
    ctx.rotate(mix(0, to.angle, t) + tug);
    const scale = mix(1, to.scale, t);
    ctx.scale(scale, scale);
    shadow(ctx, 10 + 16 * t);
    ctx.drawImage(sheet.image, -sheet.width / 2, -sheet.height / 2, sheet.width, sheet.height);
  });
}

function shadow(ctx: CanvasRenderingContext2D, size: number) {
  ctx.shadowColor = size ? 'rgba(0, 0, 0, 0.45)' : 'transparent';
  ctx.shadowBlur = size;
  ctx.shadowOffsetY = size * 0.5;
}

/** Smooth random values between 0 and 1. */
function field(): (x: number, y: number) => number {
  const size = 64;
  const grid = Float32Array.from({ length: size * size }, () => Math.random());
  const at = (x: number, y: number) => grid[(y & (size - 1)) * size + (x & (size - 1))];
  const single = (x: number, y: number) => {
    const left = Math.floor(x);
    const top = Math.floor(y);
    const u = smooth(x - left);
    const v = smooth(y - top);
    return mix(
      mix(at(left, top), at(left + 1, top), u),
      mix(at(left, top + 1), at(left + 1, top + 1), u),
      v,
    );
  };
  return (x, y) =>
    single(x, y) * 0.55 + single(x * 2.1 + 9, y * 2.1) * 0.27 + single(x * 4.3, y * 4.3 + 5) * 0.18;
}

function layer(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return [canvas, canvas.getContext('2d')!];
}

// ---- Burning ----

function glowSprite(stops: [number, string][]): HTMLCanvasElement {
  const [canvas, ctx] = layer(64, 64);
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, colour] of stops) gradient.addColorStop(at, colour);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return canvas;
}

interface Spark {
  kind: 'flame' | 'ember' | 'ash' | 'smoke';
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
}

const BURN_SECONDS = 6.2;

async function burn(scene: Scene) {
  const { ctx, sheet, sound, width, height } = scene;
  const scale = Math.min(0.86, (height * 0.74) / sheet.height);
  const pose: Pose = { x: width / 2, y: height * 0.54, scale, angle: -0.03 };
  await lift(scene, pose);
  sound.fire(BURN_SECONDS + 0.6);

  // When each spot of the page catches fire, from 0 to 1.
  const across = 170;
  const down = Math.round((across * sheet.height) / sheet.width);
  const noise = field();
  const catches = new Float32Array(across * down);
  const fromX = across * mix(0.62, 0.9, Math.random());
  for (let y = 0; y < down; y++) {
    for (let x = 0; x < across; x++) {
      const far = Math.hypot((x - fromX) * 1.15, (down - y) * 0.85) / down;
      const at = Math.max(0, far + (noise(x / 17, y / 17) - 0.5) * 0.42);
      catches[y * across + x] = at;
    }
  }
  // The same amount of paper burns every second, so the fire neither stalls nor races.
  const order = Array.from(catches.keys()).sort((a, b) => catches[a] - catches[b]);
  order.forEach((spot, i) => (catches[spot] = i / order.length));

  const [mask, maskCtx] = layer(across, down);
  const [scorch, scorchCtx] = layer(across, down);
  const maskData = maskCtx.createImageData(across, down);
  const scorchData = scorchCtx.createImageData(across, down);
  const sharp = Math.min(1.5, sheet.image.width / sheet.width);
  const [page, pageCtx] = layer(sheet.width * sharp, sheet.height * sharp);
  const yellow = glowSprite([
    [0, 'rgba(255, 244, 190, 1)'],
    [0.35, 'rgba(255, 190, 70, 0.7)'],
    [1, 'rgba(255, 110, 20, 0)'],
  ]);
  const red = glowSprite([
    [0, 'rgba(255, 150, 50, 0.9)'],
    [0.4, 'rgba(230, 70, 15, 0.5)'],
    [1, 'rgba(160, 20, 0, 0)'],
  ]);
  const grey = glowSprite([
    [0, 'rgba(120, 112, 105, 0.5)'],
    [1, 'rgba(120, 112, 105, 0)'],
  ]);
  const sparks: Spark[] = [];

  await scene.play(BURN_SECONDS + 1.6, (time, step) => {
    const front = mix(-0.02, 1.02, (time / BURN_SECONDS) ** 1.2);
    const edge: number[] = [];
    for (let i = 0; i < catches.length; i++) {
      const left = catches[i] - front;
      const at = i * 4;
      maskData.data[at + 3] = left > 0 ? 255 : 0;
      let colour: [number, number, number, number] = [0, 0, 0, 0];
      if (left > 0 && left < 0.17) {
        if (left < 0.01) colour = [255, 206, 110, 255];
        else if (left < 0.022) colour = [236, 96, 22, 255];
        else if (left < 0.055) colour = [24, 14, 9, 240];
        else colour = [86, 48, 20, 215 * (1 - (left - 0.055) / 0.115) ** 1.4];
        if (left < 0.02) edge.push(i);
      }
      scorchData.data.set(colour, at);
    }
    maskCtx.putImageData(maskData, 0, 0);
    scorchCtx.putImageData(scorchData, 0, 0);
    pageCtx.globalCompositeOperation = 'copy';
    pageCtx.drawImage(sheet.image, 0, 0, page.width, page.height);
    pageCtx.globalCompositeOperation = 'source-atop';
    pageCtx.drawImage(scorch, 0, 0, page.width, page.height);
    pageCtx.globalCompositeOperation = 'destination-in';
    pageCtx.drawImage(mask, 0, 0, page.width, page.height);

    // Firelight on the desk, flickering.
    const heat = clamp(edge.length / 160) * (0.85 + Math.random() * 0.15);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.34 * heat;
    ctx.drawImage(red, pose.x - 700, pose.y - 640, 1400, 1300);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    ctx.save();
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.angle);
    ctx.scale(scale, scale);
    shadow(ctx, 22);
    ctx.drawImage(page, -sheet.width / 2, -sheet.height / 2, sheet.width, sheet.height);
    ctx.restore();

    const spot = () => {
      const i = edge[Math.floor(Math.random() * edge.length)];
      const x = (((i % across) + 0.5) / across - 0.5) * sheet.width * scale;
      const y = ((Math.floor(i / across) + 0.5) / down - 0.5) * sheet.height * scale;
      return {
        x: pose.x + x * Math.cos(pose.angle) - y * Math.sin(pose.angle),
        y: pose.y + x * Math.sin(pose.angle) + y * Math.cos(pose.angle),
        age: 0,
      };
    };
    if (edge.length) {
      const flames = Math.min(20, edge.length / 9) * step * 60;
      for (let n = 0; n < flames; n++) {
        const [life, size] = [0.25 + Math.random() * 0.4, 18 + Math.random() * 34];
        const vy = -60 - Math.random() * 130;
        sparks.push({ kind: 'flame', ...spot(), vx: spread(22), vy, life, size });
      }
      if (Math.random() < step * 26) {
        const life = 0.9 + Math.random() * 1.7;
        const vy = -110 - Math.random() * 130;
        sparks.push({
          kind: 'ember',
          ...spot(),
          vx: spread(50),
          vy,
          life,
          size: 1 + Math.random(),
        });
      }
      if (Math.random() < step * 14) {
        const life = 1.5 + Math.random() * 1.6;
        const vy = -40 - Math.random() * 70;
        const size = 3 + Math.random() * 6;
        sparks.push({ kind: 'ash', ...spot(), vx: spread(45), vy, life, size });
      }
      if (Math.random() < step * 20) {
        const size = 50 + Math.random() * 60;
        sparks.push({ kind: 'smoke', ...spot(), vx: spread(16), vy: -90, life: 2, size });
      }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const one = sparks[i];
      one.age += step;
      if (one.age >= one.life) {
        sparks.splice(i, 1);
        continue;
      }
      const t = one.age / one.life;
      one.x += (one.vx + Math.sin(time * 5 + i) * 16) * step;
      one.y += one.vy * step;
      if (one.kind === 'flame') {
        const wide = one.size * (1 - t * 0.75);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.5 * (1 - t);
        ctx.drawImage(t < 0.4 ? yellow : red, one.x - wide / 2, one.y - wide, wide, wide * 1.9);
      } else if (one.kind === 'smoke') {
        const wide = one.size * (1 + t * 1.6);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 0.16 * Math.sin(t * Math.PI);
        ctx.drawImage(grey, one.x - wide / 2, one.y - wide / 2 - 30, wide, wide);
      } else if (one.kind === 'ember') {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 1 - t;
        ctx.fillStyle = t < 0.5 ? '#ffc56b' : '#f0611e';
        ctx.fillRect(one.x, one.y, one.size * 1.6, one.size * 1.6);
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 0.75 * (1 - t);
        ctx.fillStyle = '#1b1512';
        ctx.beginPath();
        const turn = one.age * 3 + i;
        ctx.ellipse(one.x, one.y, one.size, one.size * Math.abs(Math.sin(turn)), turn, 0, TAU);
        ctx.fill();
      }
    }
  });
}

// ---- Tearing ----

const CUTS = 4;

/** An uneven line across the page: how far off it is at each point from 0 to 1. */
function raggedEdge(size: number): Edge {
  const noise = field();
  const row = Math.random() * 50;
  return (t) => (noise(t * 6, row) - 0.5) * size * 2 + (noise(t * 45, row + 9) - 0.5) * size * 0.5;
}

interface Piece {
  image: HTMLCanvasElement;
  /** Middle, from the middle of the page. */
  x: number;
  y: number;
  width: number;
  height: number;
  right: boolean;
  low: boolean;
}

type Edge = (t: number) => number;

/** Cuts the page along some of its tears, given by their numbers. */
function tearInto(sheet: Sheet, tears: [Edge[], Edge[]], columns: number[], rows: number[]) {
  const { width, height } = sheet;
  const [upright, level] = tears;
  const sharp = Math.min(2, sheet.image.width / width);
  const margin = width * 0.04;
  const [unitX, unitY] = [width / CUTS, height / CUTS];
  const cutX = (line: number, y: number) => line * unitX + upright[line](y / height);
  const cutY = (line: number, x: number) => line * unitY + level[line](x / width);
  const pieces: Piece[] = [];
  for (let r = 0; r + 1 < rows.length; r++) {
    for (let c = 0; c + 1 < columns.length; c++) {
      const [left, right, top, bottom] = [columns[c], columns[c + 1], rows[r], rows[r + 1]];
      const [w, h] = [(right - left) * unitX, (bottom - top) * unitY];
      const [x0, y0] = [left * unitX, top * unitY];
      const outline: [number, number][] = [];
      const steps = 22 * (right - left);
      const walk = Array.from({ length: steps + 1 }, (_, i) => i / steps);
      for (const t of walk) outline.push([x0 + t * w, cutY(top, x0 + t * w)]);
      for (const t of walk) outline.push([cutX(right, y0 + t * h), y0 + t * h]);
      for (const t of walk) outline.push([x0 + w - t * w, cutY(bottom, x0 + w - t * w)]);
      for (const t of walk) outline.push([cutX(left, y0 + h - t * h), y0 + h - t * h]);
      const [image, ctx] = layer((w + margin * 2) * sharp, (h + margin * 2) * sharp);
      ctx.scale(sharp, sharp);
      ctx.translate(margin - x0, margin - y0);
      const path = new Path2D();
      for (const [x, y] of outline) path.lineTo(x, y);
      path.closePath();
      ctx.save();
      ctx.clip(path);
      ctx.drawImage(sheet.image, 0, 0, width, height);
      // Torn paper shows its pale fibres.
      ctx.strokeStyle = 'rgba(255, 252, 244, 0.85)';
      ctx.lineWidth = 3.5;
      ctx.stroke(path);
      ctx.restore();
      pieces.push({
        image,
        x: x0 + w / 2 - width / 2,
        y: y0 + h / 2 - height / 2,
        width: w + margin * 2,
        height: h + margin * 2,
        right: left >= CUTS / 2,
        low: top >= CUTS / 2,
      });
    }
  }
  return pieces;
}

async function tear(scene: Scene) {
  const { ctx, sheet, sound, width, height } = scene;
  const scale = Math.min(0.8, (height * 0.72) / sheet.height);
  const middle: Pose = { x: width / 2, y: height * 0.48, scale, angle: 0 };
  await lift(scene, middle);
  const none = () => 0;
  const ragged = () => [
    none,
    ...Array.from({ length: CUTS - 1 }, () => raggedEdge(sheet.width * 0.022)),
    none,
  ];
  const tears: [Edge[], Edge[]] = [ragged(), ragged()];
  const halves = tearInto(sheet, tears, [0, 2, 4], [0, 4]);
  const quarters = tearInto(sheet, tears, [0, 2, 4], [0, 2, 4]);
  const pieces = tearInto(sheet, tears, [0, 1, 2, 3, 4], [0, 1, 2, 3, 4]);
  const [w, h] = [sheet.width, sheet.height];

  /** Where the hands have a piece at a moment, from tearing the page in half, and in half again. */
  const held = ({ right, low }: Piece, time: number) => {
    const side = right ? 1 : -1;
    const matrix = new DOMMatrix().translateSelf(middle.x, middle.y).scaleSelf(scale);
    const second = smooth((time - 1.75) / 0.6);
    const level = low ? 1 : -1;
    // Held at the right, so the tear runs in from the left.
    matrix.translateSelf(second * 10 + w / 4, level * second * 34);
    matrix.rotateSelf(level * second * 9).translateSelf(-w / 4, 0);
    const first = smooth(time / 0.9);
    const stacked = smooth((time - 1.1) / 0.5);
    matrix.translateSelf(side * (first * 26 - stacked * (w / 4 + 26)), 0);
    matrix.translateSelf(0, h / 2);
    matrix.rotateSelf(side * (first * 11 - stacked * 8.5));
    return matrix.translateSelf(0, -h / 2);
  };
  sound.rip(0.85);
  let ripped = false;
  const RIPPING = 2.5;
  await scene.play(RIPPING, (time) => {
    if (time > 1.75 && !ripped) {
      ripped = true;
      sound.rip(0.55);
    }
    for (const piece of time < 1.75 ? halves : quarters) {
      ctx.save();
      ctx.transform(...parts(held(piece, time)));
      drawPiece(ctx, piece);
      ctx.restore();
    }
  });

  sound.rip(0.3);
  const falling = pieces.map((piece) => {
    const matrix = held(piece, RIPPING);
    const { x, y } = matrix.transformPoint(new DOMPoint(piece.x, piece.y));
    return {
      piece,
      x,
      y,
      angle: Math.atan2(matrix.b, matrix.a),
      vx: spread(300),
      vy: -120 - Math.random() * 330,
      spin: spread(3),
      sway: Math.random() * TAU,
      pace: 3 + Math.random() * 4,
    };
  });
  await scene.play(3, (time, step) => {
    for (const one of falling) {
      // Light as they are, the pieces soon fall no faster.
      one.vy = Math.min(420, one.vy + 900 * step);
      one.vx *= 1 - step * 0.9;
      one.x += (one.vx + Math.sin(time * one.pace + one.sway) * 90) * step;
      one.y += one.vy * step;
      one.angle += one.spin * step;
      ctx.save();
      ctx.translate(one.x, one.y);
      ctx.rotate(one.angle);
      const flat = Math.cos(Math.min(time * 2, 1) * Math.sin(time * one.pace + one.sway) * 1.2);
      ctx.scale(scale * flat, scale);
      ctx.translate(-one.piece.x, -one.piece.y);
      drawPiece(ctx, one.piece);
      ctx.restore();
    }
  });
}

const parts = ({
  a,
  b,
  c,
  d,
  e,
  f,
}: DOMMatrix): [number, number, number, number, number, number] => [a, b, c, d, e, f];

function drawPiece(ctx: CanvasRenderingContext2D, { image, x, y, width, height }: Piece) {
  shadow(ctx, 5);
  ctx.drawImage(image, x - width / 2, y - height / 2, width, height);
}

// ---- Crumpling ----

async function crumple(scene: Scene) {
  const { ctx, sheet, sound, width, height } = scene;
  const scale = Math.min(0.82, (height * 0.74) / sheet.height);
  const pose: Pose = { x: width / 2, y: height * 0.5, scale, angle: 0.02 };
  await lift(scene, pose);

  const [across, down] = [13, 17];
  const w = sheet.width * scale;
  const h = sheet.height * scale;
  const [texture, textureCtx] = layer(w * 1.4, h * 1.4);
  textureCtx.drawImage(sheet.image, 0, 0, texture.width, texture.height);
  const radius = w * 0.17;
  const noise = field();
  const corners = Array.from({ length: (across + 1) * (down + 1) }, (_, i) => {
    const u = (i % (across + 1)) / across;
    const v = Math.floor(i / (across + 1)) / down;
    const inside = u > 0 && u < 1 && v > 0 && v < 1 ? 0.35 : 0;
    // On the ball, the page is wrapped around with the edges tucked in anyhow.
    const around = u * TAU * 1.15 + (noise(u * 5, v * 5) - 0.5) * 2.2;
    const over = clamp(v + (noise(v * 6 + 20, u * 6) - 0.5) * 0.35) * Math.PI;
    const r = radius * (0.78 + Math.random() * 0.42);
    return {
      tx: (u + spread(inside) / across) * texture.width,
      ty: (v + spread(inside) / down) * texture.height,
      x: (u - 0.5) * w,
      y: (v - 0.5) * h,
      ballX: r * Math.sin(over) * Math.cos(around),
      ballY: -r * Math.cos(over),
      ballZ: r * Math.sin(over) * Math.sin(around),
      crease: spread(1),
      far: Math.hypot(u - 0.5, v - 0.5) * 1.41,
    };
  });
  for (const corner of corners) {
    corner.x = (corner.tx / texture.width - 0.5) * w;
    corner.y = (corner.ty / texture.height - 0.5) * h;
  }
  const faces: [number, number, number][] = [];
  for (let y = 0; y < down; y++) {
    for (let x = 0; x < across; x++) {
      const i = y * (across + 1) + x;
      const [a, b, c, d] = [i, i + 1, i + across + 1, i + across + 2];
      if (Math.random() < 0.5) faces.push([a, b, d], [a, d, c]);
      else faces.push([a, b, c], [b, d, c]);
    }
  }

  // Three squeezes of the hands.
  const SQUEEZES = [0, 0.62, 1.2];
  const squeezed = [0.42, 0.78, 1];
  const amount = (time: number) =>
    SQUEEZES.reduce((sum, start, i) => {
      const share = squeezed[i] - (squeezed[i - 1] ?? 0);
      return sum + share * smooth((time - start) / 0.42);
    }, 0);
  const TOSS = 1.95;
  const heard = new Set<number>();
  await scene.play(TOSS + 1.15, (time) => {
    SQUEEZES.forEach((start, i) => {
      if (time >= start && !heard.has(i)) {
        heard.add(i);
        sound.crumple(0.5);
      }
    });
    const thrown = Math.max(0, time - TOSS);
    if (thrown && !heard.has(9)) {
      heard.add(9);
      sound.toss(0.8);
    }
    const done = amount(time);
    const spin = thrown * 7;
    const size = 1 - Math.min(0.35, thrown * 0.35);
    const moved = corners.map((corner) => {
      const t = smooth(done * 1.45 - (1 - corner.far) * 0.45);
      const crease = corner.crease * w * 0.05 * Math.sin(Math.min(1, done * 1.6) * Math.PI * 0.8);
      const x = mix(corner.x, corner.ballX, t) + crease * 0.4 * (1 - t);
      const y = mix(corner.y, corner.ballY, t);
      const z = mix(0, corner.ballZ, t) + crease;
      return {
        x: (x * Math.cos(spin) - y * Math.sin(spin)) * size,
        y: (x * Math.sin(spin) + y * Math.cos(spin)) * size,
        z,
        tx: corner.tx,
        ty: corner.ty,
      };
    });
    ctx.translate(
      pose.x + thrown * width * 0.34,
      pose.y - thrown * height * 0.75 + thrown ** 2 * height * 1.35,
    );
    ctx.rotate(pose.angle);
    ctx.save();
    ctx.globalAlpha = 0.3;
    const wide = mix(w * 0.5, radius, done);
    const high = mix(h * 0.5, radius, done);
    ctx.filter = 'blur(14px)';
    ctx.beginPath();
    ctx.ellipse(6, 16, wide * size, high * size, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    faces
      .map((face) => face.map((i) => moved[i]))
      .sort((a, b) => a[0].z + a[1].z + a[2].z - (b[0].z + b[1].z + b[2].z))
      .forEach(([a, b, c]) => {
        const [ux, uy, uz] = [b.x - a.x, b.y - a.y, b.z - a.z];
        const [vx, vy, vz] = [c.x - a.x, c.y - a.y, c.z - a.z];
        const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        const length = Math.hypot(...normal) || 1;
        const facing = normal[2] < 0 ? -1 : 1;
        // The light comes from the upper left.
        const light = (facing * (normal[0] * -0.45 + normal[1] * -0.55 + normal[2] * 0.7)) / length;
        drawFace(ctx, texture, a, b, c, light - 0.7);
      });
  });
}

interface Corner {
  x: number;
  y: number;
  tx: number;
  ty: number;
}

/** Draws a triangle of the texture somewhere else, lighter or darker. */
function drawFace(
  ctx: CanvasRenderingContext2D,
  texture: HTMLCanvasElement,
  a: Corner,
  b: Corner,
  c: Corner,
  light: number,
) {
  const area = (b.tx - a.tx) * (c.ty - a.ty) - (c.tx - a.tx) * (b.ty - a.ty);
  if (Math.abs(area) < 1e-6) return;
  const middleX = (a.x + b.x + c.x) / 3;
  const middleY = (a.y + b.y + c.y) / 3;
  ctx.save();
  ctx.beginPath();
  for (const { x, y } of [a, b, c]) {
    // A little larger, so that no gaps show between neighbours.
    const far = Math.hypot(x - middleX, y - middleY) || 1;
    ctx.lineTo(x + ((x - middleX) / far) * 0.9, y + ((y - middleY) / far) * 0.9);
  }
  ctx.closePath();
  ctx.clip();
  ctx.save();
  const m11 = ((b.x - a.x) * (c.ty - a.ty) - (c.x - a.x) * (b.ty - a.ty)) / area;
  const m21 = ((c.x - a.x) * (b.tx - a.tx) - (b.x - a.x) * (c.tx - a.tx)) / area;
  const m12 = ((b.y - a.y) * (c.ty - a.ty) - (c.y - a.y) * (b.ty - a.ty)) / area;
  const m22 = ((c.y - a.y) * (b.tx - a.tx) - (b.y - a.y) * (c.tx - a.tx)) / area;
  ctx.transform(m11, m12, m21, m22, a.x - m11 * a.tx - m21 * a.ty, a.y - m12 * a.tx - m22 * a.ty);
  const left = Math.max(0, Math.min(a.tx, b.tx, c.tx) - 4);
  const top = Math.max(0, Math.min(a.ty, b.ty, c.ty) - 4);
  const wide = Math.min(texture.width, Math.max(a.tx, b.tx, c.tx) + 4) - left;
  const high = Math.min(texture.height, Math.max(a.ty, b.ty, c.ty) + 4) - top;
  ctx.drawImage(texture, left, top, wide, high, left, top, wide, high);
  ctx.restore();
  const alpha = Math.min(0.62, Math.abs(light) * (light < 0 ? 0.66 : 0.38));
  ctx.fillStyle = light < 0 ? `rgba(30, 20, 10, ${alpha})` : `rgba(255, 253, 246, ${alpha})`;
  ctx.fill();
  ctx.restore();
}

// ---- Shredding ----

const STRIPS = 22;
const SHRED_SECONDS = 3.3;

async function shred(scene: Scene) {
  const { ctx, sheet, sound, width, height } = scene;
  const scale = Math.min(0.62, (height * 0.46) / sheet.height, (width * 0.72) / sheet.width);
  const [w, h] = [sheet.width * scale, sheet.height * scale];
  const slot = height * 0.56;
  await lift(scene, { x: width / 2, y: slot - h / 2 - 34, scale, angle: 0 });
  const left = width / 2 - w / 2;
  const ratioX = sheet.image.width / w;
  const ratioY = sheet.image.height / h;
  const strip = w / STRIPS;
  const strips = Array.from({ length: STRIPS }, () => ({
    phase: Math.random() * TAU,
    bend: 5 + Math.random() * 11,
    drop: Math.random() * 0.35,
    drift: spread(70),
  }));

  const machine = (entered: number) => {
    const enter = (1 - smooth(entered)) * (height - slot + 60);
    const [wide, high] = [w + 84, 58];
    ctx.save();
    ctx.translate(width / 2, slot + enter);
    shadow(ctx, 26);
    const body = ctx.createLinearGradient(0, -high / 2, 0, high / 2);
    body.addColorStop(0, '#4a4c52');
    body.addColorStop(0.2, '#33353a');
    body.addColorStop(1, '#1b1c20');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.roundRect(-wide / 2, -high / 2, wide, high, 12);
    ctx.fill();
    shadow(ctx, 0);
    ctx.fillStyle = '#08080a';
    ctx.beginPath();
    ctx.roundRect(-w / 2 - 10, -high / 2 + 7, w + 20, 7, 3.5);
    ctx.fill();
    ctx.fillStyle = '#7fe08a';
    ctx.beginPath();
    ctx.arc(wide / 2 - 20, 9, 3.5, 0, TAU);
    ctx.fill();
    ctx.restore();
  };
  const mouth = slot - 20;

  await scene.play(0.55, (time) => {
    ctx.drawImage(sheet.image, left, mouth - h - 14, w, h);
    machine(time / 0.5);
  });
  sound.shred(SHRED_SECONDS);
  await scene.play(SHRED_SECONDS + 1.7, (time) => {
    const fed = Math.min(1, time / SHRED_SECONDS) * (h + 14) - 14;
    const shake = time < SHRED_SECONDS ? spread(0.8) : 0;
    if (fed < h) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, width, mouth);
      ctx.clip();
      ctx.drawImage(sheet.image, left + shake, mouth - h + fed, w, h);
      ctx.restore();
    }
    const cut = Math.max(0, fed);
    const slice = 14;
    strips.forEach((one, i) => {
      const free = Math.max(0, time - SHRED_SECONDS - one.drop);
      const fall = free ** 2 * 900;
      ctx.globalAlpha = 1;
      for (let y = 0; y < cut; y += slice) {
        const long = Math.min(slice, cut - y);
        const swing = Math.sin(time * 3.2 + one.phase + y * 0.022) * one.bend * (y / h);
        const x = left + i * strip + swing + one.drift * free;
        const from = h - cut + y;
        ctx.drawImage(
          sheet.image,
          i * strip * ratioX,
          from * ratioY,
          strip * ratioX,
          long * ratioY,
          x + 0.7,
          mouth + y + fall,
          strip - 1.4,
          long + 0.6,
        );
      }
    });
    machine(1 - smooth((time - SHRED_SECONDS - 1) / 0.6));
  });
}
