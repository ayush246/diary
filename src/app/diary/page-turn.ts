import { PAGE_H, PAGE_W } from './layout';

/** Room around the book for the page to rise into while it turns. */
export const TURN_MARGIN = 110;
const STRIPS = 110;
const CAMERA = 3400;

export interface Leaf {
  /** What shows while the leaf lies on the right-hand side. */
  right: HTMLCanvasElement;
  /** What shows once it lies on the left. */
  left: HTMLCanvasElement;
  forward: boolean;
  /** Covers turn as a board, pages bend. */
  stiff: boolean;
  /** How far it stands out beyond the pages. */
  overhang: number;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * Draws a leaf part-way through a turn. The page is treated as a sheet bent along its width:
 * the outer edge leads and the part near the binding follows, then the curve is projected.
 */
export function drawTurn(
  ctx: CanvasRenderingContext2D,
  leaf: Leaf,
  progress: number,
  resolution: number,
) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.scale(resolution, resolution);
  ctx.translate(TURN_MARGIN + PAGE_W, TURN_MARGIN + PAGE_H / 2);

  const mirror = leaf.forward ? 1 : -1;
  const bend = leaf.stiff ? 0 : 0.42;
  const leafW = PAGE_W + leaf.overhang;
  const leafH = PAGE_H + leaf.overhang * 2;
  const step = leafW / STRIPS;
  const strips: { s: number; x0: number; x1: number; zoom: number; z: number; tilt: number }[] = [];
  let x = 0;
  let z = 0;
  let reach = 0;
  for (let i = 0; i < STRIPS; i++) {
    const s = (i + 0.5) / STRIPS;
    const local = Math.max(0, Math.min(1, progress * (1 + bend) - bend * (1 - s)));
    const angle = Math.PI * smooth(local);
    const nextX = x + Math.cos(angle) * step;
    const nextZ = z + Math.sin(angle) * step;
    const zoom0 = CAMERA / (CAMERA - z);
    const zoom1 = CAMERA / (CAMERA - nextZ);
    strips.push({
      s: i * step,
      x0: x * zoom0 * mirror,
      x1: nextX * zoom1 * mirror,
      zoom: (zoom0 + zoom1) / 2,
      z: (z + nextZ) / 2,
      tilt: Math.sin(angle),
    });
    x = nextX;
    z = nextZ;
    reach = Math.max(reach, Math.abs(z));
  }

  // Shadow the leaf throws on the pages underneath.
  const lift = Math.min(1, reach / 300);
  const edge = strips[STRIPS - 1].x1;
  const shadowEnd = edge + Math.sign(edge || mirror) * 70 * lift;
  const shadow = ctx.createLinearGradient(0, 0, shadowEnd, 0);
  shadow.addColorStop(0, `rgba(34, 22, 10, ${0.38 * lift})`);
  shadow.addColorStop(0.65, `rgba(34, 22, 10, ${0.24 * lift})`);
  shadow.addColorStop(1, 'rgba(34, 22, 10, 0)');
  ctx.fillStyle = shadow;
  const shadowWidth = Math.min(PAGE_W, Math.abs(shadowEnd));
  ctx.fillRect(shadowEnd > 0 ? 0 : -shadowWidth, -PAGE_H / 2, shadowWidth, PAGE_H);

  strips.sort((a, b) => a.z - b.z);
  const texel = leaf.right.width / leafW;
  for (const strip of strips) {
    const rightHand = strip.x1 > strip.x0;
    const from = Math.min(strip.x0, strip.x1);
    const width = Math.abs(strip.x1 - strip.x0);
    if (width < 0.02) continue;
    const texture = rightHand ? leaf.right : leaf.left;
    const u = rightHand ? strip.s : leafW - strip.s - step;
    const height = leafH * strip.zoom;
    ctx.drawImage(
      texture,
      Math.max(0, u * texel),
      0,
      Math.min(step * texel, texture.width - u * texel),
      texture.height,
      from - 0.3,
      -height / 2,
      width + 0.6,
      height,
    );
    // The lamp stands at the upper left: a page facing right falls into shade.
    const shade = strip.tilt * (rightHand ? 0.16 : 0.36);
    if (shade < 0.004) continue;
    // Stops short of the rounded corners, which have nothing to shade.
    const inset = strip.s > leafW - 10 ? 9 : 0;
    ctx.fillStyle = `rgba(30, 20, 12, ${shade})`;
    ctx.fillRect(from - 0.3, inset - height / 2, width + 0.6, height - inset * 2);
  }
}
