import { HAND_FONT } from './hand-font.data';

/** One written character: its width and pen strokes in font units, y pointing up. */
export interface Shape {
  advance: number;
  strokes: number[][];
}

/** Starts every line that the diary wrote itself. A private character, so nobody types it. */
export const REPLY_MARK = '\uE000';

const ALIASES: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u00a0': ' ',
  '\u2011': '-',
  '\u2212': '-',
};

const cache = new Map<string, Shape | null>();

/** Strokes for a character, or null when the hand has no strokes for it (emoji, other scripts). */
export function shapeOf(cluster: string): Shape | null {
  let shape = cache.get(cluster);
  if (shape === undefined) {
    shape = build(cluster);
    cache.set(cluster, shape);
  }
  return shape;
}

function build(cluster: string): Shape | null {
  if (cluster === '\n' || cluster === REPLY_MARK) return { advance: 0, strokes: [] };
  if (cluster === '\t') return { advance: 1200, strokes: [] };
  if (cluster === '\u2026') {
    const dot = shapeOf('.')!;
    return {
      advance: dot.advance * 3,
      strokes: [0, 1, 2].flatMap((i) =>
        dot.strokes.map((s) => s.map((v, j) => (j % 2 ? v : v + i * dot.advance))),
      ),
    };
  }
  const key = ALIASES[cluster] ?? cluster.normalize('NFC');
  if (!Object.hasOwn(HAND_FONT, key)) return null;
  const [advance, ...strokes] = HAND_FONT[key];
  return { advance, strokes };
}

const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/** Splits text into what a reader sees as single characters. */
export function clustersOf(text: string): string[] {
  if (!segmenter || /^[\x00-\x7f]*$/.test(text)) return Array.from(text);
  return Array.from(segmenter.segment(text), (part) => part.segment);
}
