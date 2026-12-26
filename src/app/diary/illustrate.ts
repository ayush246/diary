/**
 * Pictures by the diary. The language model only says what to draw and what to write beside it;
 * the drawings themselves are doodles made by people, and end up on the page as pen strokes.
 */
import type { Day } from './companion';
import { readable } from './companion';
import { Box, doodle, THINGS } from './doodles';
import { clustersOf, shapeOf } from './hand';
import { traceOf } from './ink';
import { headingFor, PAGE_H, TEXT_LEFT, TEXT_RIGHT } from './layout';
import { Dab, encodePath, simplify, Sketch } from './sketch';

export type PictureKind = 'sketch' | 'story' | 'week';

export interface Picture {
  things: string[];
  caption: string;
}

export interface Plan {
  title: string;
  pictures: Picture[];
}

const WEEK_DAYS = 7;
const PANELS = 4;

const ILLUSTRATOR = `You are a diary that draws small doodles for the person who owns you. You plan the doodles; a pen draws them.
Answer with JSON only. "things" lists what to draw. Use only things from this list, spelled exactly the same:
${THINGS.join(', ')}.
The things show what their caption says: first look for something named in the entry, otherwise something that clearly stands for it. Use "person" for the owner and "friends" for people together. Do not repeat a thing.
Captions are plain, warm and short, addressed to the owner as "you", in the language of the entry but always in Latin letters. Write "you", never "I". Never invent events, names or facts that are not written in the diary. No emoji.
If the entry is sad or frightening, be gentle and simple, never funny.`;

/** The days a look back covers: those written on in the week up to a date. */
export function weekOf(days: Day[], date: string): Day[] {
  const [year, month, day] = date.split('-').map(Number);
  const first = Date.UTC(year, month - 1, day - WEEK_DAYS + 1);
  return days.filter((one) => {
    return one.date <= date && Date.parse(one.date) >= first && !!one.text.trim();
  });
}

/** What to ask the model, and the shape its answer must have. */
export function request(kind: PictureKind, days: Day[], date: string) {
  const picture = (most: number) => ({
    type: 'object',
    // The model fills these in from top to bottom, so it chooses things to go with the caption.
    properties: {
      caption: { type: 'string' },
      things: {
        type: 'array',
        items: { type: 'string', enum: THINGS },
        minItems: 1,
        maxItems: most,
      },
    },
    required: ['caption', 'things'],
  });
  const schema = (count: [number, number], most: number) => ({
    type: 'object',
    properties: {
      title: { type: 'string' },
      pictures: { type: 'array', items: picture(most), minItems: count[0], maxItems: count[1] },
    },
    required: ['title', 'pictures'],
  });
  const entry = `The entry of ${headingFor(date)}:\n${readable(
    days.find((day) => day.date === date)?.text ?? '',
  ).slice(-5000)}`;
  let task: string;
  let format: object;
  if (kind === 'week') {
    const week = weekOf(days, date);
    const texts = week.map(
      (day, i) => `Day ${i + 1}, ${headingFor(day.date)}:\n${readable(day.text).slice(0, 1500)}`,
    );
    task = `${texts.join('\n\n')}\n\nSum up each day as one picture, in the same order: ${week.length} in all. Each has one thing that stands for that day, and a caption of at most 14 words that says what mattered. The title is at most 4 words and sums up the whole week.`;
    format = schema([week.length, week.length], 1);
  } else if (kind === 'story') {
    task = `${entry}\n\nRetell this entry as a picture story in exactly ${PANELS} panels. First go through the entry from its first sentence to its last and pick the ${PANELS} events that matter most, then give each its own panel, in the order they happened. Include what the day was mainly about. Each panel has a caption of at most 11 words that says what happened, and one or two things to draw. The title is at most 4 words.`;
    format = schema([PANELS, PANELS], 2);
  } else {
    task = `${entry}\n\nDraw the two or three things that mattered most in this entry. Each picture has a caption of at most 4 words and one thing. The title is at most 3 words.`;
    format = schema([1, 3], 1);
  }
  return {
    messages: [
      { role: 'system', content: ILLUSTRATOR },
      { role: 'user', content: task },
    ],
    format,
    length: 700,
    temperature: 0.4,
  };
}

/** Only what the hand can write. */
const legible = (value: unknown, longest: number) => {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return clustersOf(text)
    .filter((cluster) => shapeOf(cluster))
    .join('')
    .trim()
    .slice(0, longest);
};

/** Reads the model's answer, or returns null when there is nothing in it to draw. */
export function readPlan(answer: string): Plan | null {
  let data: { title?: unknown; pictures?: unknown } | null;
  try {
    data = JSON.parse(answer);
  } catch {
    return null;
  }
  if (!Array.isArray(data?.pictures)) return null;
  const pictures = (data.pictures as Partial<Picture>[]).map((picture): Picture => {
    const things = Array.isArray(picture?.things) ? picture.things : [];
    return {
      things: [...new Set(things.filter((thing) => THINGS.includes(thing)))].slice(0, 2),
      caption: legible(picture?.caption, 120),
    };
  });
  if (!pictures.some(({ things }) => things.length)) return null;
  return { title: legible(data.title, 40), pictures };
}

// ---- Putting it on the page ----

const MAIN = 0;
const NEUTRAL = 1;
const RED = 2;
const GREEN = 3;
const YELLOW = 4;

const COLOURS: [number, string][] = [
  [
    RED,
    'heart,apple,strawberry,hot air balloon,campfire,fireplace,firetruck,lobster,crab,mushroom,birthday cake,stop sign,lollipop,watermelon,steak',
  ],
  [
    GREEN,
    'tree,leaf,grass,bush,cactus,palm tree,house plant,garden,broccoli,frog,sea turtle,crocodile,asparagus,peas,pear,snake,flower',
  ],
  [
    YELLOW,
    'sun,star,moon,banana,lightning,light bulb,candle,crown,cookie,pizza,cat,lion,giraffe,duck,bee,bread,lantern,floor lamp,pineapple,trumpet,saxophone',
  ],
];
const colourOf = (thing: string) =>
  COLOURS.find(([, things]) => things.split(',').includes(thing))?.[0] ?? MAIN;

const DOODLE_NIB = 1.9;
const TITLE_SCALE = 0.034;
const CAPTION_SCALE = 0.0215;
const CAPTION_LINE = 23;
/** The top of the lowest strip of a page, where a few doodles fit under a short entry. */
export const STRIP_TOP = 545;
const WIDTH = TEXT_RIGHT - TEXT_LEFT;

const widthOf = (text: string, scale: number) =>
  clustersOf(text).reduce((sum, cluster) => sum + (shapeOf(cluster)?.advance ?? 0) * scale, 0);

export function wrap(text: string, width: number, scale: number, most: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(' ').filter(Boolean)) {
    const longer = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
    if (lines.length && widthOf(longer, scale) <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  if (lines.length <= most) return lines;
  const kept = lines.slice(0, most);
  kept[most - 1] = kept[most - 1].replace(/[\s.,;:!?]+$/, '') + '…';
  return kept;
}

class Sheet {
  readonly sketches: Sketch[] = [];

  constructor(private readonly page: number) {}

  private stroke(dabs: Dab[], ink: number) {
    const inside = dabs.map(({ x, y, width }) => ({
      x: Math.max(4, Math.min(TEXT_RIGHT + 34, x)),
      y: Math.max(4, Math.min(PAGE_H - 4, y)),
      width,
    }));
    this.sketches.push({ page: this.page, ink, path: encodePath(simplify(inside)), byDiary: true });
  }

  text(text: string, x: number, y: number, scale: number, ink: number) {
    for (const cluster of clustersOf(text)) {
      const shape = shapeOf(cluster);
      if (!shape) continue;
      const width = shape.advance * scale;
      const glyph = { key: 0, cluster, page: 0, line: 0, x, y, width, scale, shape, reply: true };
      for (const { points } of traceOf(glyph, this.page + 1).strokes) {
        const dabs: Dab[] = [];
        for (let i = 0; i < points.length; i += 2) {
          dabs.push({ x: points[i], y: points[i + 1], width: 44 * scale });
        }
        this.stroke(dabs, ink);
      }
      x += width;
    }
  }

  centred(text: string, middle: number, y: number, scale: number, ink: number) {
    this.text(text, middle - widthOf(text, scale) / 2, y, scale, ink);
  }

  thing(thing: string, box: Box, rest = 1) {
    for (const dabs of doodle(thing, box, DOODLE_NIB, Math.random, rest))
      this.stroke(dabs, colourOf(thing));
  }

  /** One thing fills the box. Two share it, one near and one further away. */
  scene(things: string[], { x, y, width, height }: Box) {
    if (things.length === 1) return this.thing(things[0], { x, y, width, height }, 0.6);
    const [near, far] = things;
    if (!near) return;
    const size = { width: width * 0.56, height: height * 0.6 };
    this.thing(far, { x: x + width - size.width, y, ...size }, 0.3);
    this.thing(near, { x, y: y + height - size.height, ...size });
  }

  /** A line drawn without a ruler. */
  line(x1: number, y1: number, x2: number, y2: number, ink: number) {
    const bow = (Math.random() - 0.5) * 4;
    const dabs = Array.from({ length: 13 }, (_, i): Dab => {
      const t = i / 12;
      const off = Math.sin(t * Math.PI) * bow + (Math.random() - 0.5) * 0.5;
      const across = Math.abs(x2 - x1) > Math.abs(y2 - y1);
      return {
        x: x1 + (x2 - x1) * t + (across ? 0 : off),
        y: y1 + (y2 - y1) * t + (across ? off : 0),
        width: 1.3,
      };
    });
    this.stroke(dabs, ink);
  }

  frame({ x, y, width, height }: Box) {
    this.line(x - 3, y, x + width + 2, y + 1, NEUTRAL);
    this.line(x + width, y - 3, x + width - 1, y + height + 3, NEUTRAL);
    this.line(x + width + 3, y + height, x - 2, y + height - 1, NEUTRAL);
    this.line(x, y + height + 2, x + 1, y - 2, NEUTRAL);
  }
}

/** Lays a plan out on a page. Days belong to the pictures of a week, in the same order. */
export function compose(kind: PictureKind, plan: Plan, page: number, top: number, days: Day[]) {
  const sheet = new Sheet(page);
  const middle = (TEXT_LEFT + TEXT_RIGHT) / 2;
  const title = wrap(plan.title, WIDTH, TITLE_SCALE, 1)[0] ?? '';

  if (kind === 'sketch') {
    const pictures = plan.pictures.filter(({ things }) => things.length).slice(0, 3);
    const share = WIDTH / pictures.length;
    pictures.forEach(({ things, caption }, i) => {
      const x = TEXT_LEFT + i * share;
      const size = Math.min(share - 24, 135);
      // Not quite in a row, the way doodles land on a page.
      const y = top + (i % 2 ? 14 : 0);
      sheet.thing(things[0], { x: x + (share - size) / 2, y, width: size, height: 120 });
      wrap(caption, share - 10, CAPTION_SCALE, 2).forEach((line, n) =>
        sheet.centred(line, x + share / 2, y + 147 + n * CAPTION_LINE, CAPTION_SCALE, GREEN),
      );
    });
    return sheet.sketches;
  }

  sheet.centred(title, middle, top + 22, TITLE_SCALE, MAIN);
  const start = top + 48;
  const room = PAGE_H - 34 - start;
  if (kind === 'story') {
    const gap = 18;
    const width = (WIDTH - gap) / 2;
    const pitch = room / 2;
    const height = pitch - CAPTION_LINE * 3 - 22;
    plan.pictures.slice(0, PANELS).forEach(({ things, caption }, i) => {
      const x = TEXT_LEFT + (i % 2) * (width + gap);
      const y = start + Math.floor(i / 2) * pitch;
      sheet.frame({ x, y, width, height });
      sheet.scene(things, { x: x + 12, y: y + 14, width: width - 24, height: height - 26 });
      wrap(caption, width, CAPTION_SCALE, 3).forEach((line, n) =>
        sheet.text(line, x + 2, y + height + 24 + n * CAPTION_LINE, CAPTION_SCALE, GREEN),
      );
    });
    return sheet.sketches;
  }

  const pitch = Math.min(118, room / Math.max(1, days.length));
  days.forEach(({ date }, i) => {
    const { things, caption } = plan.pictures[i] ?? { things: [], caption: '' };
    const y = start + i * pitch;
    const size = pitch - 16;
    const box = { x: TEXT_LEFT, y: y + 4, width: 108, height: size };
    if (things[0]) sheet.thing(things[0], box, 0.4);
    const [weekday, rest] = headingFor(date).split(', ');
    const label = `${weekday} ${rest.split(' ')[0]}`;
    sheet.text(label, TEXT_LEFT + 128, y + 24, CAPTION_SCALE * 1.1, RED);
    const lines = wrap(caption, WIDTH - 128, CAPTION_SCALE, pitch > 95 ? 3 : 2);
    lines.forEach((line, n) =>
      sheet.text(line, TEXT_LEFT + 128, y + 49 + n * CAPTION_LINE, CAPTION_SCALE, GREEN),
    );
  });
  return sheet.sketches;
}
