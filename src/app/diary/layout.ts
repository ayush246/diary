import { clustersOf, REPLY_MARK, Shape, shapeOf } from './hand';
import type { Sketch } from './sketch';

/** Page geometry, in the book's own units. The whole book is scaled to fit the window. */
export const PAGE_W = 560;
export const PAGE_H = 780;
export const LINE_H = 31;
export const FIRST_BASELINE = 84;
export const LAST_LINE = 20;
export const TEXT_LEFT = 70;
export const TEXT_RIGHT = 516;

const BODY_LINE = 2;
const BODY_SCALE = 0.0285;
const HEADER_SCALE = 0.034;
/** Font units an unsupported character takes up when it cannot be measured. */
const FALLBACK_ADVANCE = 620;

export interface Glyph {
  /** Offset in the entry's text. Characters of the date heading have negative keys. */
  key: number;
  cluster: string;
  page: number;
  line: number;
  x: number;
  y: number;
  width: number;
  scale: number;
  shape: Shape | null;
  /** Written by the diary itself, in its own ink and hand. */
  reply?: boolean;
}

export interface Row {
  page: number;
  line: number;
  y: number;
  stops: { offset: number; x: number }[];
}

export interface EntryLayout {
  date: string;
  text: string;
  glyphs: Glyph[];
  byKey: Map<number, Glyph>;
  rows: Row[];
  sketches: Sketch[];
  pages: number;
}

/** What stays of a day when one of its pages is torn out. */
export function withoutPage(
  entry: EntryLayout,
  page: number,
): { text: string; sketches: Sketch[] } {
  const gone = entry.glyphs.filter((glyph) => glyph.key >= 0 && glyph.page === page);
  let text = entry.text;
  if (gone.length) {
    const last = gone[gone.length - 1];
    const end = last.key + last.cluster.length;
    let before = text.slice(0, gone[0].key);
    let after = text.slice(end);
    // The rest of a reply that began on the page is still the diary's.
    const next = entry.byKey.get(end);
    if (next?.reply && next.cluster !== REPLY_MARK && next.cluster !== '\n') {
      after = REPLY_MARK + after;
    }
    if (before && after && !before.endsWith('\n')) before += '\n';
    text = before + after;
  }
  const sketches = entry.sketches
    .filter((sketch) => sketch.page !== page)
    .map((sketch) => (sketch.page > page ? { ...sketch, page: sketch.page - 1 } : sketch));
  return { text, sketches };
}

export interface CaretSpot {
  page: number;
  x: number;
  y: number;
}

/** Width in font units of a character that has no strokes. */
export type Measure = (cluster: string) => number;

export const baselineOf = (line: number) => FIRST_BASELINE + line * LINE_H;

export function headingFor(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  const value = new Date(year, month - 1, day);
  const part = (options: Intl.DateTimeFormatOptions) => value.toLocaleDateString('en-GB', options);
  return `${part({ weekday: 'long' })}, ${day} ${part({ month: 'long' })} ${year}`;
}

export function layOut(
  date: string,
  text: string,
  measure: Measure = () => FALLBACK_ADVANCE,
  sketches: Sketch[] = [],
): EntryLayout {
  const glyphs: Glyph[] = [];
  const heading = Array.from(headingFor(date));
  let x = TEXT_LEFT;
  heading.forEach((cluster, i) => {
    const shape = shapeOf(cluster);
    const width = (shape?.advance ?? FALLBACK_ADVANCE) * HEADER_SCALE;
    glyphs.push({
      key: i - heading.length,
      cluster,
      page: 0,
      line: 0,
      x,
      y: baselineOf(0),
      width,
      scale: HEADER_SCALE,
      shape,
    });
    x += width;
  });

  let page = 0;
  let line = BODY_LINE;
  let wordStart = glyphs.length;
  x = TEXT_LEFT;
  const newLine = () => {
    x = TEXT_LEFT;
    if (++line > LAST_LINE) {
      line = 0;
      page++;
    }
  };

  let offset = 0;
  let reply = false;
  let lineStart = true;
  for (const cluster of clustersOf(text)) {
    if (lineStart) reply = cluster === REPLY_MARK;
    lineStart = cluster === '\n';
    const shape = shapeOf(cluster);
    const width = (shape?.advance ?? measure(cluster)) * BODY_SCALE;
    const blank = /^\s$/.test(cluster);
    if (!blank && x + width > TEXT_RIGHT) {
      const word = glyphs.slice(wordStart);
      newLine();
      // Carry the unfinished word over, unless it already fills a line by itself.
      if (word.length && word[0].x > TEXT_LEFT) {
        for (const glyph of word) {
          glyph.page = page;
          glyph.line = line;
          glyph.x = x;
          glyph.y = baselineOf(line);
          x += glyph.width;
        }
      } else {
        wordStart = glyphs.length;
      }
    }
    glyphs.push({
      key: offset,
      cluster,
      page,
      line,
      x,
      y: baselineOf(line),
      width,
      scale: BODY_SCALE,
      shape,
      reply,
    });
    x += width;
    offset += cluster.length;
    if (cluster === '\n') newLine();
    if (blank) wordStart = glyphs.length;
  }

  const rows: Row[] = [];
  const addStop = (stop: { page: number; line: number; x: number }, at: number) => {
    let row = rows.at(-1);
    if (!row || row.page !== stop.page || row.line !== stop.line) {
      row = { page: stop.page, line: stop.line, y: baselineOf(stop.line), stops: [] };
      rows.push(row);
    }
    // Spaces may hang past the margin, but the caret should not.
    row.stops.push({ offset: at, x: Math.min(stop.x, TEXT_RIGHT + 8) });
  };
  for (const glyph of glyphs) if (glyph.key >= 0) addStop(glyph, glyph.key);
  addStop({ page, line, x }, text.length);

  return {
    date,
    text,
    glyphs,
    byKey: new Map(glyphs.map((glyph) => [glyph.key, glyph])),
    rows,
    sketches,
    // A page that was drawn on stays, even when the text no longer reaches it.
    pages: sketches.reduce((pages, sketch) => Math.max(pages, sketch.page + 1), page + 1),
  };
}

function locate(layout: EntryLayout, offset: number): { row: number; stop: number } {
  for (let row = layout.rows.length - 1; row >= 0; row--) {
    const { stops } = layout.rows[row];
    if (stops[0].offset > offset) continue;
    let stop = stops.length - 1;
    while (stops[stop].offset > offset) stop--;
    return { row, stop };
  }
  return { row: 0, stop: 0 };
}

export function caretAt(layout: EntryLayout, offset: number): CaretSpot {
  const at = locate(layout, offset);
  const row = layout.rows[at.row];
  return { page: row.page, x: row.stops[at.stop].x, y: row.y };
}

function nearestStop(row: Row, x: number): number {
  return row.stops.reduce((best, stop) =>
    Math.abs(stop.x - x) < Math.abs(best.x - x) ? stop : best,
  ).offset;
}

/** The text offset closest to a point on one of the entry's pages. */
export function offsetAt(layout: EntryLayout, page: number, x: number, y: number): number {
  const rows = layout.rows.filter((row) => row.page === page);
  if (!rows.length) return layout.text.length;
  const line = Math.ceil((y - FIRST_BASELINE - 7) / LINE_H);
  if (line > rows[rows.length - 1].line) return rows[rows.length - 1].stops.at(-1)!.offset;
  return nearestStop(
    rows.find((row) => row.line >= line)!,
    x,
  );
}

export type CaretMove = 'up' | 'down' | 'home' | 'end';

export function moveCaret(layout: EntryLayout, offset: number, move: CaretMove, goalX?: number) {
  const at = locate(layout, offset);
  const row = layout.rows[at.row];
  if (move === 'home') return row.stops[0].offset;
  if (move === 'end') return row.stops.at(-1)!.offset;
  const target = layout.rows[at.row + (move === 'up' ? -1 : 1)];
  if (!target) return move === 'up' ? 0 : layout.text.length;
  return nearestStop(target, goalX ?? row.stops[at.stop].x);
}

export interface Revision {
  /** Keys of the characters the pen still has to write. */
  pending: Set<number>;
  /** Whether ink already on the page moved or disappeared. */
  disturbed: boolean;
}

/** More than this arriving at once is a paste, and appears without being written out. */
const PASTE_LIMIT = 600;

/** Works out what the pen has to do after the text of an entry changed. */
export function revise(
  before: EntryLayout,
  after: EntryLayout,
  pending: ReadonlySet<number>,
): Revision {
  const oldLength = before.text.length;
  const newLength = after.text.length;
  const shortest = Math.min(oldLength, newLength);
  let prefix = 0;
  while (prefix < shortest && before.text[prefix] === after.text[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < shortest - prefix &&
    before.text[oldLength - 1 - suffix] === after.text[newLength - 1 - suffix]
  )
    suffix++;

  const pasted = newLength - suffix - prefix > PASTE_LIMIT;
  const result: Revision = { pending: new Set(), disturbed: pasted };
  let kept = 0;
  for (const glyph of after.glyphs) {
    const { key } = glyph;
    const inPrefix = key < prefix;
    const inSuffix = key >= newLength - suffix;
    const oldKey = inPrefix ? key : inSuffix ? key - newLength + oldLength : NaN;
    const old = before.byKey.get(oldKey);
    if (!old || old.cluster !== glyph.cluster) {
      if (!pasted) result.pending.add(key);
      continue;
    }
    if (pending.has(oldKey)) {
      result.pending.add(key);
      continue;
    }
    kept++;
    const changedLine = old.page !== glyph.page || old.line !== glyph.line;
    if (changedLine || old.x !== glyph.x || old.reply !== glyph.reply) result.disturbed = true;
    // A word that no longer fits is written again on the next line.
    if (changedLine && inPrefix) result.pending.add(key);
  }
  let inked = 0;
  for (const glyph of before.glyphs) if (!pending.has(glyph.key)) inked++;
  if (kept < inked) result.disturbed = true;
  return result;
}
