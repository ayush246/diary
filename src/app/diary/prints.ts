import { clustersOf, shapeOf } from './hand';
import { drawInk, measureFallback } from './ink';
import type { Glyph } from './layout';
import { Box, lengthOf, Media, printOf } from './media';

type Ctx = CanvasRenderingContext2D;

const CAPTION_SCALE = 0.0215;
const SMALLEST_CAPTION = 0.0155;
const PHOTO_PAPER = '#fbf9f3';
const PEN_ON_PHOTO_PAPER = '#25283a';

/** Paints a photo or video as a print lying on the page. */
export function drawPrint(
  ctx: Ctx,
  media: Media,
  image: ImageBitmap | null | undefined,
  ink: string,
) {
  const { width, height, picture } = printOf(media);
  const framed = media.style === 'tape' || media.style === 'polaroid';
  ctx.save();
  ctx.translate(media.x, media.y);
  ctx.rotate(media.angle);

  // Shadows are measured in canvas pixels, whatever the scale.
  const { a, b } = ctx.getTransform();
  const pixels = Math.hypot(a, b);
  const lying = framed ? { x: -width / 2, y: -height / 2, width, height } : picture;
  ctx.save();
  ctx.shadowColor = 'rgba(30, 20, 8, 0.42)';
  ctx.shadowBlur = 7 * pixels;
  ctx.shadowOffsetY = 2.5 * pixels;
  ctx.fillStyle = framed ? PHOTO_PAPER : '#d9d2c3';
  ctx.fillRect(lying.x, lying.y, lying.width, lying.height);
  ctx.restore();

  if (image) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, picture.x, picture.y, picture.width, picture.height);
    // A little gloss, and an edge where the picture ends.
    const gloss = ctx.createLinearGradient(picture.x, picture.y, -picture.x, -picture.y);
    gloss.addColorStop(0, 'rgba(255, 255, 255, 0.13)');
    gloss.addColorStop(0.45, 'rgba(255, 255, 255, 0)');
    gloss.addColorStop(1, 'rgba(0, 0, 0, 0.07)');
    ctx.fillStyle = gloss;
    ctx.fillRect(picture.x, picture.y, picture.width, picture.height);
  } else {
    ctx.fillStyle = '#cfc8b8';
    ctx.fillRect(picture.x, picture.y, picture.width, picture.height);
    if (image === null) {
      ctx.fillStyle = '#6d6558';
      ctx.font = '13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('File missing', 0, picture.y + picture.height / 2 + 4, picture.width - 8);
      ctx.textAlign = 'left';
    }
  }
  ctx.strokeStyle = 'rgba(40, 30, 15, 0.22)';
  ctx.lineWidth = 0.6;
  ctx.strokeRect(picture.x, picture.y, picture.width, picture.height);

  if (media.kind === 'video' && image !== null) drawPlay(ctx, picture, media.seconds);
  if (media.style === 'tape') drawTape(ctx, width, height, media.id);
  if (media.style === 'corners') drawCorners(ctx, picture);
  if (media.caption) {
    const room = framed ? width - 16 : width;
    const middle = (picture.y + picture.height + height / 2) / 2;
    drawCaption(ctx, media.caption, room, middle + 5, framed ? PEN_ON_PHOTO_PAPER : ink);
  }
  ctx.restore();
}

function drawPlay(ctx: Ctx, picture: Box, seconds?: number) {
  const y = picture.y + picture.height / 2;
  const size = Math.min(22, picture.height * 0.2, picture.width * 0.2);
  ctx.fillStyle = 'rgba(20, 16, 12, 0.6)';
  ctx.beginPath();
  ctx.arc(0, y, size, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(-size * 0.32, y - size * 0.48);
  ctx.lineTo(size * 0.52, y);
  ctx.lineTo(-size * 0.32, y + size * 0.48);
  ctx.fill();
  if (!seconds) return;
  const label = lengthOf(seconds);
  ctx.font = '11px sans-serif';
  const wide = ctx.measureText(label).width + 8;
  const [right, bottom] = [picture.x + picture.width - 5, picture.y + picture.height - 5];
  ctx.fillStyle = 'rgba(20, 16, 12, 0.6)';
  ctx.fillRect(right - wide, bottom - 15, wide, 15);
  ctx.fillStyle = '#fff';
  ctx.fillText(label, right - wide + 4, bottom - 4);
}

/** Two strips of tape across opposite corners, never quite the same. */
function drawTape(ctx: Ctx, width: number, height: number, id: string) {
  const uneven = (parseInt(id.slice(0, 4), 16) / 0xffff - 0.5) * 0.35;
  const long = Math.min(64, width * 0.36);
  for (const [x, y, angle] of [
    [-width / 2 + 7, -height / 2 + 7, -Math.PI / 4 + uneven],
    [width / 2 - 7, -height / 2 + 7, Math.PI / 4 + uneven * 0.6],
  ]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = 'rgba(232, 217, 168, 0.72)';
    ctx.beginPath();
    ctx.moveTo(-long / 2, -8.5);
    ctx.lineTo(long / 2, -8.5);
    // Torn off against the teeth of the dispenser.
    for (let i = 0; i <= 6; i++) ctx.lineTo(long / 2 - (i % 2 ? 2.5 : 0), -8.5 + (i * 17) / 6);
    for (let i = 6; i >= 0; i--) ctx.lineTo(-long / 2 + (i % 2 ? 2.5 : 0), -8.5 + (i * 17) / 6);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(-long / 2 + 3, -6, long - 6, 3);
    ctx.restore();
  }
}

function drawCorners(ctx: Ctx, { x, y, width, height }: Box) {
  const size = Math.min(24, width * 0.16);
  ctx.fillStyle = '#26211d';
  for (const [cornerX, cornerY, dx, dy] of [
    [x - 3, y - 3, 1, 1],
    [x + width + 3, y - 3, -1, 1],
    [x - 3, y + height + 3, 1, -1],
    [x + width + 3, y + height + 3, -1, -1],
  ]) {
    ctx.beginPath();
    ctx.moveTo(cornerX, cornerY);
    ctx.lineTo(cornerX + dx * size, cornerY);
    ctx.lineTo(cornerX, cornerY + dy * size);
    ctx.fill();
  }
}

const advance = (cluster: string) => shapeOf(cluster)?.advance ?? measureFallback(cluster);

function drawCaption(ctx: Ctx, caption: string, room: number, y: number, colour: string) {
  let clusters = clustersOf(caption);
  const units = (all: string[]) => all.reduce((sum, cluster) => sum + advance(cluster), 0);
  const scale = Math.max(SMALLEST_CAPTION, Math.min(CAPTION_SCALE, room / units(clusters)));
  if (units(clusters) * scale > room) {
    while (clusters.length && (units(clusters) + advance('…')) * scale > room) {
      clusters = clusters.slice(0, -1);
    }
    clusters.push('…');
  }
  let x = (-units(clusters) * scale) / 2;
  const glyphs = clusters.map((cluster): Glyph => {
    const width = advance(cluster) * scale;
    x += width;
    const shape = shapeOf(cluster);
    return { key: 0, cluster, page: 0, line: 0, x: x - width, y, width, scale, shape };
  });
  drawInk(ctx, glyphs, 3, colour);
}
