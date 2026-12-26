import { dabsOf, drawDabs, Sketch } from './sketch';
import { THEMES } from './themes';

const MARGIN = 24;
const LONGEST = 768;
const SHORTEST = 160;
const MOST = 2;

/** What the owner drew, without the pictures the diary made itself. */
export const ownDrawings = (sketches: Sketch[]) => sketches.filter(({ byDiary }) => !byDiary);

/** The latest drawings as PNG files in base64, one for each page, in ink on white paper. */
export function picturesOf(sketches: Sketch[]): string[] {
  const own = ownDrawings(sketches);
  const pages = [...new Set(own.map(({ page }) => page))].sort((a, b) => a - b).slice(-MOST);
  return pages.map((page) => {
    const strokes = own.filter((sketch) => sketch.page === page);
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const { x, y } of strokes.flatMap(dabsOf)) {
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
    const width = Math.max(SHORTEST, box[2] - box[0] + MARGIN * 2);
    const height = Math.max(SHORTEST, box[3] - box[1] + MARGIN * 2);
    const scale = Math.min(2, LONGEST / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.translate(width / 2 - (box[0] + box[2]) / 2, height / 2 - (box[1] + box[3]) / 2);
    // Always the inks for light paper, whatever theme is in use.
    const { inks } = THEMES[0];
    for (const sketch of strokes) {
      drawDabs(ctx, dabsOf(sketch), (inks[sketch.ink] ?? inks[0]).colour);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  });
}
