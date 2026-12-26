import { DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { PAGE_H, PAGE_W } from './layout';
import {
  addBinding,
  addGrain,
  addPebbles,
  addWeave,
  COVER_H,
  COVER_W,
  letter,
  press,
  random,
  sheen,
  sprig,
} from './texture';

type Ctx = CanvasRenderingContext2D;
type ThemeId = 'heirloom' | 'midnight' | 'wildflower' | 'field' | 'indigo';

export interface Ink {
  name: string;
  colour: string;
}

/**
 * Everything painted onto the book. The desk, the pen and the controls take their colours from
 * themes.scss, under the same id.
 */
export interface Theme {
  id: ThemeId;
  name: string;
  /** The board under the endpapers, and the back cover. */
  board: string;
  paper: {
    base: string;
    /** Tint towards the edges and in the fold, as r, g, b. */
    age: string;
    fold: string;
    /** Light on the curve beside the fold, weaker on dark paper. */
    glow?: number;
    fibre: string;
    rule: 'lines' | 'dots' | 'grid' | 'none';
    ruleColour: string;
    margin?: string;
  };
  /** Drawings refer to inks by position: main, neutral, red, green, yellow. */
  inks: [Ink, Ink, Ink, Ink, Ink];
  /** Paints COVER_W by COVER_H, with the spine on the left. */
  cover(ctx: Ctx): void;
  /** Paints PAGE_W by PAGE_H. */
  endpaper(ctx: Ctx): void;
}

const fill = (ctx: Ctx, colour: string | CanvasGradient) => {
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, COVER_W, COVER_H);
};

/** Middle of the part of the cover right of the hinge. */
const MIDDLE = (COVER_W + 54) / 2;

const heirloom: Theme = {
  id: 'heirloom',
  name: 'Heirloom',
  board: '#1b382f',
  paper: {
    base: '#f6f0e1',
    age: '176, 134, 72',
    fold: '58, 42, 24',
    fibre: 'rgba(120, 92, 52, 0.12)',
    rule: 'lines',
    ruleColour: 'rgba(92, 122, 158, 0.34)',
    margin: 'rgba(190, 82, 76, 0.42)',
  },
  inks: [
    { name: 'Blue-black', colour: '#1d2a4d' },
    { name: 'Black', colour: '#1c1a19' },
    { name: 'Red', colour: '#a8281f' },
    { name: 'Green', colour: '#24663f' },
    { name: 'Ochre', colour: '#bd7a14' },
  ],
  cover(ctx) {
    fill(ctx, sheen(ctx, '#2f594b', '#1f3f36', '#142a24'));
    addPebbles(ctx, 'rgba(164, 206, 186, 0.08)', 'rgba(6, 18, 14, 0.24)');
    addGrain(ctx, 0.6, 1.3);
    addBinding(ctx);
    const gilt = sheen(ctx, '#e3c987', '#b38f4a', '#ecd596', '#9d7a3a');
    const [left, top, right, bottom] = [82, 40, COVER_W - 34, COVER_H - 40];
    press(ctx, gilt, (colour) => {
      ctx.strokeStyle = ctx.fillStyle = colour;
      ctx.lineWidth = 2;
      ctx.strokeRect(left, top, right - left, bottom - top);
      // The inner line bows inwards at each corner, around a small fan.
      ctx.lineWidth = 0.9;
      const [l, t, r, b, n] = [left + 9, top + 9, right - 9, bottom - 9, 46];
      ctx.beginPath();
      ctx.moveTo(l + n, t);
      ctx.lineTo(r - n, t);
      ctx.arc(r, t, n, Math.PI, Math.PI / 2, true);
      ctx.lineTo(r, b - n);
      ctx.arc(r, b, n, -Math.PI / 2, Math.PI, true);
      ctx.lineTo(l + n, b);
      ctx.arc(l, b, n, 0, -Math.PI / 2, true);
      ctx.lineTo(l, t + n);
      ctx.arc(l, t, n, Math.PI / 2, 0, true);
      ctx.stroke();
      for (const [x, y, turn] of [
        [l, t, 0],
        [r, t, 1],
        [r, b, 2],
        [l, b, 3],
      ]) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate((turn * Math.PI) / 2);
        for (let i = 0; i < 5; i++) {
          ctx.save();
          ctx.rotate(0.12 + i * 0.333);
          ctx.beginPath();
          ctx.moveTo(6, 0);
          ctx.quadraticCurveTo(22, -5.5, 35, 0);
          ctx.quadraticCurveTo(22, 5.5, 6, 0);
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }
      letter(ctx, 'Diary', MIDDLE, 345, 0.13, colour);
      // A lozenge between two tapering rules.
      ctx.beginPath();
      ctx.moveTo(MIDDLE - 95, 478);
      ctx.quadraticCurveTo(MIDDLE - 40, 475, MIDDLE - 14, 478);
      ctx.quadraticCurveTo(MIDDLE - 40, 481, MIDDLE - 95, 478);
      ctx.moveTo(MIDDLE + 95, 478);
      ctx.quadraticCurveTo(MIDDLE + 40, 475, MIDDLE + 14, 478);
      ctx.quadraticCurveTo(MIDDLE + 40, 481, MIDDLE + 95, 478);
      ctx.moveTo(MIDDLE, 470);
      ctx.lineTo(MIDDLE + 6, 478);
      ctx.lineTo(MIDDLE, 486);
      ctx.lineTo(MIDDLE - 6, 478);
      ctx.fill();
    });
  },
  endpaper(ctx) {
    // Combed marbling, the traditional lining of a bound book.
    fill(ctx, '#5a2c29');
    const colours = ['#8d4a3c', '#b08d5f', '#3f201f', '#2f5548', '#7a3a33'];
    ctx.lineWidth = 4.6;
    ctx.globalAlpha = 0.34;
    for (let row = -6; row < 125; row++) {
      ctx.strokeStyle = colours[(row + 10) % colours.length];
      ctx.beginPath();
      for (let x = -6; x <= PAGE_W + 6; x += 3) {
        const comb = Math.sqrt(
          Math.abs(Math.sin((x * Math.PI) / 40 + Math.sin(row * 0.11) * 0.25)),
        );
        ctx.lineTo(x, row * 6.6 - comb * 22 + Math.sin(x * 0.013 + row * 0.16) * 9);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  },
};

const STARS_PLOUGH = [
  [0, 0],
  [62, -26],
  [104, -14],
  [150, 8],
  [158, 54],
  [226, 62],
  [238, 6],
];

function nightSky(ctx: Ctx, seed: number, count: number, height: number) {
  const next = random(seed);
  for (let i = 0; i < count; i++) {
    ctx.globalAlpha = 0.25 + next() * 0.75;
    ctx.beginPath();
    ctx.arc(next() * COVER_W, next() * height, 0.4 + next() ** 4 * 1.7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function constellation(
  ctx: Ctx,
  x: number,
  y: number,
  size: number,
  points: number[][],
  loop: number,
) {
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  points.forEach(([px, py]) => ctx.lineTo(x + px * size, y + py * size));
  // The last star joins back up, which closes the bowl of the Plough.
  ctx.lineTo(x + points[loop][0] * size, y + points[loop][1] * size);
  ctx.stroke();
  for (const [px, py] of points) {
    ctx.save();
    ctx.translate(x + px * size, y + py * size);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 ? 1.5 : 5.2;
      ctx.lineTo(Math.cos((i * Math.PI) / 4) * r, Math.sin((i * Math.PI) / 4) * r);
    }
    ctx.fill();
    ctx.restore();
  }
}

const midnight: Theme = {
  id: 'midnight',
  name: 'Midnight',
  board: '#10162c',
  paper: {
    base: '#232a40',
    age: '8, 11, 26',
    fold: '4, 6, 16',
    glow: 0.035,
    fibre: 'rgba(170, 186, 226, 0.06)',
    rule: 'dots',
    ruleColour: 'rgba(168, 184, 226, 0.36)',
  },
  inks: [
    { name: 'Silver', colour: '#dde3f3' },
    { name: 'Chalk', colour: '#fbf8ee' },
    { name: 'Coral', colour: '#f39483' },
    { name: 'Mint', colour: '#8fd6b2' },
    { name: 'Gold', colour: '#ecc668' },
  ],
  cover(ctx) {
    fill(ctx, sheen(ctx, '#223058', '#151d3b', '#0c1124'));
    addWeave(ctx, 'rgba(150, 172, 230, 0.05)', 'rgba(0, 0, 0, 0.16)', 2.6);
    addGrain(ctx, 0.5, 1);
    addBinding(ctx);
    const silver = sheen(ctx, '#f3f6ff', '#a4b0ce', '#eef2ff', '#8d99ba');
    ctx.save();
    ctx.beginPath();
    ctx.rect(56, 0, COVER_W, COVER_H);
    ctx.clip();
    press(ctx, silver, (colour) => {
      ctx.fillStyle = ctx.strokeStyle = colour;
      nightSky(ctx, 41, 260, COVER_H);
      // The circles and hours of a star chart, turning around the moon.
      const [x, y] = [MIDDLE, 250];
      ctx.lineWidth = 0.8;
      for (const r of [112, 168, 174, 262, 350]) {
        ctx.globalAlpha = r === 168 || r === 174 ? 0.9 : 0.42;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      for (let i = 0; i < 72; i++) {
        const a = (i * Math.PI) / 36;
        const [from, to] = i % 6 ? [168, 174] : [158, 184];
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * from, y + Math.sin(a) * from);
        ctx.lineTo(x + Math.cos(a) * to, y + Math.sin(a) * to);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(x, y, 70, Math.PI * 0.32, Math.PI * 1.42, false);
      ctx.arc(x + 27, y - 9, 57, Math.PI * 1.36, Math.PI * 0.4, true);
      ctx.fill();
      constellation(ctx, 120, 712, 0.82, STARS_PLOUGH, 3);
      letter(ctx, 'Diary', MIDDLE, 570, 0.098, colour);
    });
    ctx.restore();
  },
  endpaper(ctx) {
    fill(ctx, '#1a2342');
    ctx.fillStyle = ctx.strokeStyle = '#8d9cc9';
    nightSky(ctx, 77, 330, PAGE_H);
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 0.8;
    for (let r = 90; r < 900; r += 90) {
      ctx.beginPath();
      ctx.arc(PAGE_W * 0.62, PAGE_H * 0.44, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.65;
    constellation(ctx, 120, 210, 1.1, STARS_PLOUGH, 3);
    // Cassiopeia, across the pole from the Plough.
    const queen = [[0, 0], [36, 40], [78, 14], [116, 56], [152, 18]]; // prettier-ignore
    constellation(ctx, 250, 540, 1.3, queen, 4);
    ctx.globalAlpha = 1;
  },
};

const FLOWERS = ['daisy', 'bell', 'berry'] as const;

const wildflower: Theme = {
  id: 'wildflower',
  name: 'Wildflower',
  board: '#a8686c',
  paper: {
    base: '#fcf7f0',
    age: '206, 150, 128',
    fold: '92, 58, 50',
    fibre: 'rgba(150, 104, 84, 0.13)',
    rule: 'none',
    ruleColour: '',
  },
  inks: [
    { name: 'Plum', colour: '#54284a' },
    { name: 'Sepia', colour: '#463127' },
    { name: 'Poppy', colour: '#bd3a34' },
    { name: 'Moss', colour: '#51692f' },
    { name: 'Marigold', colour: '#c9820f' },
  ],
  cover(ctx) {
    fill(ctx, sheen(ctx, '#cc8c8d', '#b97779', '#9f6165'));
    addWeave(ctx, 'rgba(255, 236, 226, 0.14)', 'rgba(92, 38, 42, 0.13)', 3.1);
    addGrain(ctx, 0.5, 1.1);
    addBinding(ctx, 0.75);
    const next = random(12);
    const petals = ['#f7e6d3', '#f0c17c', '#8d3a4a', '#e9d2e4'];
    const count = 26;
    ctx.save();
    ctx.shadowColor = 'rgba(70, 24, 26, 0.4)';
    ctx.shadowBlur = 2;
    ctx.shadowOffsetY = 1.2;
    for (let i = 0; i < count; i++) {
      const at = (i / count) * Math.PI * 2 - Math.PI / 2;
      const inward = i % 2 === 1;
      const x = MIDDLE + Math.cos(at) * 150;
      const y = 286 + Math.sin(at) * 176;
      sprig(ctx, {
        x,
        y,
        angle: at + Math.PI / 2 + (inward ? 0.5 : -0.5),
        length: (inward ? 62 : 84) + next() * 22,
        curl: inward ? -0.55 : 0.6,
        stem: '#4e5b3c',
        leaf: i % 3 ? '#5f6e47' : '#7e8a5c',
        petal: petals[(i * 3 + (i >> 2)) % petals.length],
        heart: '#c98a2c',
        flower: FLOWERS[(i + (i >> 1)) % 3],
      });
    }
    ctx.restore();
    press(ctx, '#fbeedd', (colour) => letter(ctx, 'Diary', MIDDLE, 304, 0.088, colour));
  },
  endpaper(ctx) {
    fill(ctx, '#ecd9c9');
    const next = random(30);
    ctx.globalAlpha = 0.62;
    for (let row = 0; row < 9; row++) {
      for (let column = 0; column < 6; column++) {
        const i = row * 5 + column * 2;
        sprig(ctx, {
          x: column * 104 + (row % 2 ? 52 : 0) + next() * 14,
          y: row * 98 + 66,
          angle: -Math.PI / 2 + (next() - 0.5) * 1.1,
          length: 56 + next() * 12,
          curl: (next() - 0.5) * 1.1,
          stem: '#8c9270',
          leaf: '#a0a681',
          petal: ['#c1797b', '#d39c55', '#a2647c'][i % 3],
          heart: '#fbeedd',
          flower: FLOWERS[i % 3],
        });
      }
    }
    ctx.globalAlpha = 1;
  },
};

const field: Theme = {
  id: 'field',
  name: 'Field notes',
  board: '#a37d50',
  paper: {
    base: '#f7f5ea',
    age: '150, 142, 104',
    fold: '52, 48, 34',
    fibre: 'rgba(110, 100, 70, 0.13)',
    rule: 'grid',
    ruleColour: 'rgba(86, 140, 128, 0.26)',
  },
  inks: [
    { name: 'Graphite', colour: '#34363a' },
    { name: 'Navy', colour: '#1f3a68' },
    { name: 'Signal red', colour: '#c23a22' },
    { name: 'Forest', colour: '#2d6146' },
    { name: 'Amber', colour: '#c67f12' },
  ],
  cover(ctx) {
    fill(ctx, sheen(ctx, '#c79f6e', '#b98f5d', '#a87f50'));
    // Flecks and fibres of recycled card.
    const next = random(5);
    for (let i = 0; i < 2600; i++) {
      const x = next() * COVER_W;
      const y = next() * COVER_H;
      const a = next() * Math.PI;
      const length = 1 + next() ** 3 * 13;
      ctx.strokeStyle = i % 3 ? 'rgba(84, 52, 22, 0.2)' : 'rgba(255, 234, 196, 0.24)';
      ctx.lineWidth = 0.5 + next() * 0.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * length, y + Math.sin(a) * length);
      ctx.stroke();
    }
    addGrain(ctx, 0.9, 1);
    // Black cloth tape over the spine.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, 74, COVER_H);
    ctx.clip();
    fill(ctx, '#23262a');
    addWeave(ctx, 'rgba(255, 255, 255, 0.07)', 'rgba(0, 0, 0, 0.3)', 2.4);
    ctx.restore();
    ctx.fillStyle = 'rgba(50, 28, 8, 0.28)';
    ctx.fillRect(74, 0, 2, COVER_H);
    addBinding(ctx, 0.8);

    // A paper label, stuck on by hand.
    ctx.save();
    ctx.translate(MIDDLE + 12, 262);
    ctx.rotate(-0.012);
    ctx.shadowColor = 'rgba(50, 28, 8, 0.45)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1.5;
    ctx.fillStyle = '#f6f1e2';
    ctx.beginPath();
    ctx.roundRect(-165, -108, 330, 216, 7);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#b5402b';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.roundRect(-154, -97, 308, 194, 3);
    ctx.stroke();
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.roundRect(-148, -91, 296, 182, 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(52, 54, 58, 0.45)';
    ctx.beginPath();
    for (const y of [32, 62]) {
      ctx.moveTo(-122, y);
      ctx.lineTo(122, y);
    }
    ctx.stroke();
    letter(ctx, 'Diary', 0, 24, 0.082, '#2b2e33');
    ctx.restore();

    // A compass rose, stamped a little unevenly.
    ctx.save();
    ctx.translate(MIDDLE + 12, 640);
    ctx.globalAlpha = 0.72;
    ctx.strokeStyle = ctx.fillStyle = '#4a3018';
    ctx.lineWidth = 1.4;
    for (const r of [58, 63]) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let i = 0; i < 8; i++) {
      const long = i % 2 ? 30 : 74;
      ctx.beginPath();
      ctx.moveTo(0, -long);
      ctx.lineTo(9, -9);
      ctx.lineTo(0, 0);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, -long);
      ctx.lineTo(-9, -9);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.stroke();
      ctx.rotate(Math.PI / 4);
    }
    ctx.restore();
  },
  endpaper(ctx) {
    // Contour lines of a hill that does not exist.
    fill(ctx, '#d9dcc6');
    ctx.strokeStyle = '#7d8f72';
    for (let level = 1; level < 44; level++) {
      ctx.lineWidth = level % 5 ? 0.7 : 1.5;
      ctx.globalAlpha = level % 5 ? 0.55 : 0.75;
      ctx.beginPath();
      for (let i = 0; i <= 180; i++) {
        const a = (i * Math.PI) / 90;
        const wobble =
          1 +
          0.2 * Math.sin(a * 2 + 0.6 + level * 0.03) +
          0.11 * Math.sin(a * 3 + 2 - level * 0.05) +
          0.045 * Math.sin(a * 7 + level * 0.09);
        const r = level * 17 * wobble;
        ctx.lineTo(205 + Math.cos(a) * r, 300 + Math.sin(a) * r * 1.15);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  },
};

const indigo: Theme = {
  id: 'indigo',
  name: 'Indigo waves',
  board: '#1c3358',
  paper: {
    base: '#f8f6ee',
    age: '168, 160, 128',
    fold: '40, 46, 58',
    fibre: 'rgba(104, 112, 104, 0.2)',
    rule: 'lines',
    ruleColour: 'rgba(56, 86, 132, 0.24)',
  },
  inks: [
    { name: 'Indigo', colour: '#1b3a6b' },
    { name: 'Sumi', colour: '#1d1d20' },
    { name: 'Vermilion', colour: '#cb3f20' },
    { name: 'Pine', colour: '#2f6650' },
    { name: 'Turmeric', colour: '#c58a12' },
  ],
  cover(ctx) {
    // Seigaiha: rows of overlapping waves, painted from the top down.
    fill(ctx, '#1f3d6b');
    const r = 33;
    for (let row = 0; row * r * 0.5 < COVER_H + r; row++) {
      for (let x = row % 2 ? 0 : -r; x < COVER_W + r; x += r * 2) {
        const y = row * r * 0.5;
        for (const [size, colour] of [
          [1, '#e9ebe4'],
          [0.93, '#23457a'],
          [0.72, '#d5dbdf'],
          [0.655, '#23457a'],
          [0.45, '#d5dbdf'],
          [0.385, '#1f3d6b'],
        ] as const) {
          ctx.fillStyle = colour;
          ctx.beginPath();
          ctx.arc(x, y, r * size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    fill(
      ctx,
      sheen(ctx, 'rgba(40, 74, 128, 0.18)', 'rgba(22, 44, 84, 0.34)', 'rgba(8, 20, 46, 0.55)'),
    );
    addWeave(ctx, 'rgba(255, 255, 255, 0.07)', 'rgba(6, 16, 40, 0.2)', 2.7);
    addGrain(ctx, 0.5, 1);
    addBinding(ctx, 0.9);

    // The title slip, with a seal below.
    ctx.save();
    ctx.shadowColor = 'rgba(4, 10, 28, 0.55)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 1.5;
    ctx.fillStyle = '#f3eedf';
    ctx.fillRect(MIDDLE - 128, 176, 256, 232);
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#1b3a6b';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(MIDDLE - 119, 185, 238, 214);
    ctx.restore();
    letter(ctx, 'Diary', MIDDLE, 306, 0.078, '#1a2b4c');
    ctx.fillStyle = '#c13d22';
    ctx.beginPath();
    ctx.arc(MIDDLE, 361, 13, 0, Math.PI * 2);
    ctx.fill();
  },
  endpaper(ctx) {
    // Shippo: interlocking circles.
    fill(ctx, '#dfe3e0');
    ctx.strokeStyle = '#7f97b4';
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 1.3;
    const r = 35;
    for (let row = -1; row * r < PAGE_H + r; row++) {
      for (let x = row % 2 ? 0 : -r; x < PAGE_W + r; x += r * 2) {
        ctx.beginPath();
        ctx.arc(x, row * r, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  },
};

export const THEMES: readonly Theme[] = [heirloom, midnight, wildflower, field, indigo];

/** Also read by the script in index.html, which sets the desk before the first paint. */
const THEME_KEY = 'diary.theme';

@Injectable({ providedIn: 'root' })
export class DiaryThemes {
  private readonly root = inject(DOCUMENT).documentElement;
  readonly current = signal<Theme>(heirloom);

  constructor() {
    try {
      const saved = globalThis.localStorage?.getItem(THEME_KEY);
      this.current.set(THEMES.find(({ id }) => id === saved) ?? heirloom);
    } catch {
      // Storage is unavailable: start with the first theme.
    }
  }

  choose(theme: Theme) {
    this.current.set(theme);
    this.root.dataset['theme'] = theme.id;
    try {
      localStorage.setItem(THEME_KEY, theme.id);
    } catch {
      // The choice then only lasts until the page is closed.
    }
  }
}
