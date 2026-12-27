/** Photos and videos stuck onto a page. The files themselves are stored apart from the day. */
import { PAGE_H, PAGE_W } from './page-size';

export const PRINT_STYLES = ['tape', 'polaroid', 'corners', 'plain'] as const;
export type PrintStyle = (typeof PRINT_STYLES)[number];

export interface Media {
  /** Names the two stored files: the full one, and a small preview for the page. */
  id: string;
  kind: 'photo' | 'video';
  /** MIME types of the full file and of the preview. */
  type: string;
  previewType: string;
  page: number;
  /** Middle of the print on the page. */
  x: number;
  y: number;
  /** Width of the whole print, frame included. */
  width: number;
  /** Width of the picture divided by its height. */
  aspect: number;
  /** In radians. */
  angle: number;
  style: PrintStyle;
  caption?: string;
  /** Length of a video. */
  seconds?: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const SMALLEST = 70;
const EDGE = 8;
/** Prints stay below the date on the first page of a day. */
const HEADING_BOTTOM = 104;
/** Room kept free between a print and the writing around it. */
const AIR = 9;

const BORDER: Record<PrintStyle, number> = { tape: 8, polaroid: 10, corners: 0, plain: 0 };
const FOOT = { polaroid: 38, captioned: 30 };

/** A print around its middle, before it is turned: the whole of it, and the picture in it. */
export function printOf(media: Media): { width: number; height: number; picture: Box } {
  const { width, style, caption, aspect } = media;
  const border = BORDER[style];
  const foot = style === 'polaroid' ? FOOT.polaroid : caption ? FOOT.captioned : border;
  const picture = { width: width - border * 2, height: (width - border * 2) / aspect };
  const height = border + picture.height + foot;
  return { width, height, picture: { ...picture, x: border - width / 2, y: border - height / 2 } };
}

/** The upright box that a turned print fits in. */
export function boundsOf(media: Media): Box {
  const { width, height } = printOf(media);
  const cos = Math.abs(Math.cos(media.angle));
  const sin = Math.abs(Math.sin(media.angle));
  const wide = width * cos + height * sin;
  const high = width * sin + height * cos;
  return { x: media.x - wide / 2, y: media.y - high / 2, width: wide, height: high };
}

/** Whether a point is on a print. */
export function covers(media: Media, x: number, y: number): boolean {
  const { width, height } = printOf(media);
  const [dx, dy] = [x - media.x, y - media.y];
  const cos = Math.cos(-media.angle);
  const sin = Math.sin(-media.angle);
  return Math.abs(dx * cos - dy * sin) <= width / 2 && Math.abs(dx * sin + dy * cos) <= height / 2;
}

/** Makes a print fit on its page, moving it and if need be shrinking it. */
export function fitted(media: Media): Media {
  const top = media.page ? EDGE : HEADING_BOTTOM;
  const room = { width: PAGE_W - EDGE * 2, height: PAGE_H - EDGE - top };
  let fit = { ...media, width: Math.max(SMALLEST, media.width) };
  for (let i = 0; i < 40; i++) {
    const { width, height } = boundsOf(fit);
    if (width <= room.width && height <= room.height) break;
    fit = { ...fit, width: fit.width * 0.94 };
  }
  const { width, height } = boundsOf(fit);
  const within = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
  return {
    ...fit,
    x: within(fit.x, EDGE + width / 2, PAGE_W - EDGE - width / 2),
    y: within(fit.y, top + height / 2, PAGE_H - EDGE - height / 2),
  };
}

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** What writing has to keep clear of on a page. */
export const obstaclesOn = (all: Media[], page: number): Box[] =>
  all
    .filter((media) => media.page === page)
    .map((media) => {
      const { x, y, width, height } = boundsOf(media);
      return { x: x - AIR, y: y - AIR, width: width + AIR * 2, height: height + AIR * 2 };
    });

/** The first page from the given one, and the spot on it, where a print covers nothing. */
export function findRoom(media: Media, taken: (page: number) => Box[]): Media {
  for (let page = media.page; page < media.page + 50; page++) {
    const boxes = taken(page);
    const start = fitted({ ...media, page });
    const { width, height } = boundsOf(start);
    const top = page ? 40 : HEADING_BOTTOM;
    for (let y = top + height / 2; y <= PAGE_H - EDGE - height / 2; y += 12) {
      for (const x of [PAGE_W - 40 - width / 2, 66 + width / 2]) {
        const spot = fitted({ ...start, x, y });
        const box = boundsOf(spot);
        if (!boxes.some((one) => overlap(one, box))) return spot;
      }
    }
  }
  return fitted(media);
}

/** Adds what only another copy of the day has. */
export function mergeMedia(current: Media[], other: Media[]): Media[] {
  const known = new Set(current.map(({ id }) => id));
  const missing = other.filter(({ id }) => !known.has(id));
  return missing.length ? [...current, ...missing] : current;
}

export const lengthOf = (seconds: number) => {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};
