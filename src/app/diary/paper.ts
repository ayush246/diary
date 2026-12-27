import { drawInk } from './ink';
import {
  EntryLayout,
  FIRST_BASELINE,
  LAST_LINE,
  LINE_H,
  PAGE_H,
  PAGE_W,
  TEXT_LEFT,
} from './layout';
import type { Media } from './media';
import { drawPrint } from './prints';
import { dabsOf, drawDabs, Sketch } from './sketch';
import { addGrain, COVER_H, COVER_W, createCanvas, OVERHANG, random } from './texture';
import { Theme, THEMES } from './themes';

export type Side = 'left' | 'right';

/** One side of a leaf in the book. */
export type Face =
  { kind: 'cover' | 'endpaper' | 'blank' } | { kind: 'page'; date: string; page: number };

type Ctx = CanvasRenderingContext2D;

/** Rounds the two corners away from the spine. */
function clipCorners(ctx: Ctx, side: Side, width: number, height: number, radius: number) {
  ctx.beginPath();
  ctx.roundRect(
    0,
    0,
    width,
    height,
    side === 'right' ? [0, radius, radius, 0] : [radius, 0, 0, radius],
  );
  ctx.clip();
}

/** Light and shade of a page that rises out of the fold and then lies flat. */
function addFold(ctx: Ctx, side: Side, colour: string, strength: number, glow: number) {
  const [from, to] = side === 'right' ? [0, 190] : [PAGE_W, PAGE_W - 190];
  const shade = ctx.createLinearGradient(from, 0, to, 0);
  shade.addColorStop(0, `rgba(${colour}, ${strength})`);
  shade.addColorStop(0.08, `rgba(${colour}, ${strength * 0.5})`);
  shade.addColorStop(0.24, `rgba(${colour}, ${strength * 0.16})`);
  shade.addColorStop(0.44, `rgba(255, 255, 255, ${glow * 0.7})`);
  shade.addColorStop(0.66, `rgba(255, 255, 255, ${glow})`);
  shade.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
}

function addRuling(ctx: Ctx, { rule, ruleColour, margin }: Theme['paper']) {
  const first = FIRST_BASELINE + 5.5;
  ctx.strokeStyle = ctx.fillStyle = ruleColour;
  ctx.lineWidth = 0.8;
  if (rule === 'lines') {
    ctx.beginPath();
    for (let line = 0; line <= LAST_LINE; line++) {
      ctx.moveTo(0, first + line * LINE_H);
      ctx.lineTo(PAGE_W, first + line * LINE_H);
    }
    ctx.stroke();
  } else if (rule !== 'none') {
    // Two squares to a line of writing.
    const pitch = LINE_H / 2;
    const top = first % pitch;
    const left = (PAGE_W % pitch) / 2;
    ctx.beginPath();
    if (rule === 'grid') {
      for (let y = top; y < PAGE_H; y += pitch) {
        ctx.moveTo(0, y);
        ctx.lineTo(PAGE_W, y);
      }
      for (let x = left; x < PAGE_W; x += pitch) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, PAGE_H);
      }
      ctx.stroke();
    } else {
      for (let y = top + pitch; y < PAGE_H - 8; y += pitch) {
        for (let x = left + pitch; x < PAGE_W - 8; x += pitch) {
          ctx.moveTo(x + 1, y);
          ctx.arc(x, y, 1, 0, Math.PI * 2);
        }
      }
      ctx.fill();
    }
  }
  if (margin) {
    ctx.strokeStyle = margin;
    ctx.beginPath();
    ctx.moveTo(TEXT_LEFT - 14, 0);
    ctx.lineTo(TEXT_LEFT - 14, PAGE_H);
    ctx.stroke();
  }
}

function paintPaper(ctx: Ctx, side: Side, { paper }: Theme) {
  ctx.fillStyle = paper.base;
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  // Paper darkens from its edges.
  const age = ctx.createRadialGradient(PAGE_W / 2, PAGE_H / 2, 250, PAGE_W / 2, PAGE_H / 2, 560);
  age.addColorStop(0, `rgba(${paper.age}, 0)`);
  age.addColorStop(1, `rgba(${paper.age}, 0.22)`);
  ctx.fillStyle = age;
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  addGrain(ctx, 0.75, 0.9);

  const next = random(side === 'left' ? 21 : 99);
  ctx.strokeStyle = paper.fibre;
  ctx.lineWidth = 0.5;
  for (let i = 0; i < 110; i++) {
    const x = next() * PAGE_W;
    const y = next() * PAGE_H;
    const angle = next() * Math.PI;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + 4, y + 3, x + Math.cos(angle) * 11, y + Math.sin(angle) * 11);
    ctx.stroke();
  }
  addRuling(ctx, paper);
  addFold(ctx, side, paper.fold, 0.5, paper.glow ?? 0.1);
}

const seedOf = (date: string, page: number) => Number(date.slice(8)) + page * 3.7;

/** Paints the front of a closed diary. */
export function renderCover(theme: Theme, resolution: number): HTMLCanvasElement {
  const [element, ctx] = createCanvas(COVER_W * resolution, COVER_H * resolution);
  ctx.scale(resolution, resolution);
  clipCorners(ctx, 'right', COVER_W, COVER_H, 11);
  theme.cover(ctx);
  return element;
}

const REPLY_INK = 3;

export class PagePainter {
  /** Finds the picture of a photo or video. */
  pictureOf: (media: Media) => ImageBitmap | null | undefined = () => undefined;

  private readonly blanks = new Map<string, HTMLCanvasElement>();
  private resolution = 1;
  private theme = THEMES[0];

  /** Sets the look, and how many canvas pixels one book unit takes. */
  prepare(theme: Theme, resolution: number) {
    if (resolution === this.resolution && theme === this.theme) return;
    this.resolution = resolution;
    this.theme = theme;
    this.blanks.clear();
  }

  /** The colour of the owner's writing, or of the diary's replies. */
  inkFor(reply = false) {
    return this.inkColour(reply ? REPLY_INK : 0);
  }

  private cached(id: string, create: () => HTMLCanvasElement): HTMLCanvasElement {
    let element = this.blanks.get(id);
    if (!element) this.blanks.set(id, (element = create()));
    return element;
  }

  private blank(kind: 'paper' | 'endpaper', side: Side): HTMLCanvasElement {
    return this.cached(kind + side, () => {
      const [element, ctx] = createCanvas(PAGE_W * this.resolution, PAGE_H * this.resolution);
      ctx.scale(this.resolution, this.resolution);
      clipCorners(ctx, side, PAGE_W, PAGE_H, kind === 'paper' ? 8 : 3);
      if (kind === 'paper') paintPaper(ctx, side, this.theme);
      else {
        this.theme.endpaper(ctx);
        addGrain(ctx, 0.8, 1);
        addFold(ctx, side, this.theme.paper.fold, 0.6, 0.02);
      }
      return element;
    });
  }

  /** The front cover, COVER_W by COVER_H. */
  cover(): HTMLCanvasElement {
    return this.cached('cover', () => renderCover(this.theme, this.resolution));
  }

  /** The inside of the front cover: the endpaper pasted onto the board. */
  insideCover(): HTMLCanvasElement {
    return this.cached('inside', () => {
      const [element, ctx] = createCanvas(COVER_W * this.resolution, COVER_H * this.resolution);
      ctx.scale(this.resolution, this.resolution);
      clipCorners(ctx, 'left', COVER_W, COVER_H, 11);
      ctx.fillStyle = this.theme.board;
      ctx.fillRect(0, 0, COVER_W, COVER_H);
      ctx.drawImage(this.blank('endpaper', 'left'), OVERHANG, OVERHANG, PAGE_W, PAGE_H);
      return element;
    });
  }

  /** Paints a face onto a canvas context, leaving out characters that are still to be written. */
  paint(
    ctx: Ctx,
    face: Face | undefined,
    side: Side,
    layout?: EntryLayout,
    pending?: ReadonlySet<number>,
    undrawn?: ReadonlySet<Sketch>,
  ) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    if (!face) return;
    ctx.drawImage(this.blank(face.kind === 'endpaper' ? 'endpaper' : 'paper', side), 0, 0);
    ctx.scale(this.resolution, this.resolution);
    if (face.kind !== 'page' || !layout) return;
    for (const media of layout.media) {
      if (media.page === face.page) drawPrint(ctx, media, this.pictureOf(media), this.inkFor());
    }
    const written = layout.glyphs.filter(
      (glyph) => glyph.page === face.page && !pending?.has(glyph.key),
    );
    for (const reply of [false, true]) {
      const glyphs = written.filter((glyph) => !!glyph.reply === reply);
      drawInk(ctx, glyphs, seedOf(face.date, face.page), this.inkFor(reply));
    }
    for (const sketch of layout.sketches) {
      if (sketch.page === face.page && !undrawn?.has(sketch))
        drawDabs(ctx, dabsOf(sketch), this.inkColour(sketch.ink));
    }
  }

  inkColour(ink: number): string {
    return (this.theme.inks[ink] ?? this.theme.inks[0]).colour;
  }

  seed(date: string, page: number) {
    return seedOf(date, page);
  }

  render(
    face: Face | undefined,
    side: Side,
    layout?: EntryLayout,
    pending?: ReadonlySet<number>,
    undrawn?: ReadonlySet<Sketch>,
  ): HTMLCanvasElement {
    const [element, ctx] = createCanvas(PAGE_W * this.resolution, PAGE_H * this.resolution);
    this.paint(ctx, face, side, layout, pending, undrawn);
    return element;
  }
}
