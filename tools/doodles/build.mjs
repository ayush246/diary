// Picks a few typical drawings of each thing from Google's Quick, Draw! dataset
// (https://github.com/googlecreativelab/quickdraw-dataset, CC BY 4.0) and packs them for the diary.
// Usage: node tools/doodles/build.mjs   Only the start of each file is downloaded, about 45 MB in all.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LIST =
  'https://raw.githubusercontent.com/googlecreativelab/quickdraw-dataset/master/categories.txt';
const FILES = 'https://storage.googleapis.com/quickdraw_dataset/full/simplified/';
const SAMPLE_BYTES = 140_000;
const PER_THING = 3;
/** Weapons, things nobody could make out, and things that don't belong in a diary. */
const LEFT_OUT = new Set(
  `aircraft carrier,animal migration,anvil,axe,bandage,beard,bottlecap,bulldozer,camouflage,cannon,
  ceiling fan,circle,cooler,dishwasher,diving board,drill,elbow,garden hose,goatee,hexagon,
  hockey puck,hot tub,jail,knee,knife,line,lipstick,nail,nose,octagon,pliers,pond,pool,power outlet,rifle,skull,
  spreadsheet,square,squiggle,stitches,string bean,sword,syringe,The Great Wall of China,
  The Mona Lisa,toe,toilet,triangle,underwear,waterslide,zigzag`.split(/,\s*/),
);

/** Chosen drawings that turned out badly, by position. Look through them after changing the choice. */
const REJECTED = {
  dog: [0, 2],
  bridge: [2],
  train: [0],
  'alarm clock': [1],
  frog: [0],
  bird: [1],
  bread: [1],
  hammer: [2],
  mountain: [1],
  beach: [2],
  raccoon: [1],
  'swing set': [0],
  cloud: [0],
  chair: [2],
  clarinet: [0],
  snowflake: [0],
  church: [1],
  elephant: [1],
  dolphin: [2],
  'house plant': [0],
  'soccer ball': [0],
  wristwatch: [0, 2],
  yoga: [0],
  truck: [0],
  key: [1],
  arm: [1],
  sandwich: [0],
  fish: [0],
  hedgehog: [2],
  guitar: [0],
  butterfly: [2],
  map: [0],
  sheep: [0],
  windmill: [1],
  camel: [2],
  couch: [0],
  mouse: [0],
  hurricane: [1],
  necklace: [1],
  zebra: [1],
  stove: [1],
};

const GRID = 24;

/** A small blurred picture of a drawing, to compare it with others. */
function picture(strokes) {
  const cells = new Float32Array(GRID * GRID);
  const xs = strokes.flatMap(([x]) => x);
  const ys = strokes.flatMap(([, y]) => y);
  const left = (255 - Math.max(...xs)) / 2;
  const top = (255 - Math.max(...ys)) / 2;
  for (const [x, y] of strokes) {
    for (let i = 1; i < x.length; i++) {
      const steps = Math.ceil(Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]) / 4) || 1;
      for (let s = 0; s <= steps; s++) {
        const px = ((left + x[i - 1] + ((x[i] - x[i - 1]) * s) / steps) / 256) * GRID;
        const py = ((top + y[i - 1] + ((y[i] - y[i - 1]) * s) / steps) / 256) * GRID;
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const cx = Math.floor(px) + dx;
            const cy = Math.floor(py) + dy;
            if (cx < 0 || cy < 0 || cx >= GRID || cy >= GRID) continue;
            const at = cy * GRID + cx;
            cells[at] = Math.max(cells[at], dx || dy ? 0.5 : 1);
          }
        }
      }
    }
  }
  const length = Math.hypot(...cells) || 1;
  return cells.map((value) => value / length);
}

function choose(drawings) {
  const points = (drawing) => drawing.reduce((sum, [x]) => sum + x.length, 0);
  const usable = drawings
    .filter((drawing) => points(drawing) <= 170 && drawing.length <= 24)
    .map((drawing) => ({ drawing, points: points(drawing), picture: picture(drawing) }));
  const mean = new Float32Array(GRID * GRID);
  for (const { picture } of usable) picture.forEach((value, i) => (mean[i] += value));
  const typical = (one) => one.picture.reduce((sum, value, i) => sum + value * mean[i], 0);
  // Among the drawings that look most like all the others, the careful ones have more points.
  const best = usable
    .sort((a, b) => typical(b) - typical(a))
    .slice(0, Math.max(PER_THING, Math.ceil(usable.length * 0.22)))
    .sort((a, b) => b.points - a.points);
  const skip = Math.floor(best.length * 0.12);
  return best.slice(skip, skip + PER_THING).map(({ drawing }) => drawing);
}

/** Each stroke is its number of points, followed by x and y of each, all single bytes. */
const pack = (drawing) =>
  Buffer.from(
    drawing.flatMap(([x, y]) => [x.length, ...x.flatMap((value, i) => [value, y[i]])]),
  ).toString('base64');

async function things() {
  const names = (await (await fetch(LIST)).text()).split('\n').map((name) => name.trim());
  return names.filter((name) => name && !LEFT_OUT.has(name));
}

async function drawingsOf(name) {
  const response = await fetch(`${FILES}${encodeURIComponent(name)}.ndjson`, {
    headers: { Range: `bytes=0-${SAMPLE_BYTES}` },
  });
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  const lines = (await response.text()).split('\n').slice(0, -1);
  return lines.map((line) => JSON.parse(line)).filter(({ recognized }) => recognized);
}

const names = await things();
const packed = {};
const queue = [...names];
await Promise.all(
  Array.from({ length: 12 }, async () => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      packed[name] = choose((await drawingsOf(name)).map(({ drawing }) => drawing))
        .filter((_, i) => !REJECTED[name]?.includes(i))
        .map(pack);
    }
  }),
);

const key = (name) => name.toLowerCase().replace(/^the /, '').replaceAll('-', ' ');
const lines = names.map((name) => `  '${key(name)}': '${packed[name].join(' ')}',`);
writeFileSync(
  fileURLToPath(new URL('../../src/app/diary/doodles.data.ts', import.meta.url)),
  `// Generated by tools/doodles/build.mjs. Do not edit.
// Drawings by players of Quick, Draw!, made available by Google under CC BY 4.0:
// https://github.com/googlecreativelab/quickdraw-dataset
// prettier-ignore
export const DOODLES: Record<string, string> = {
${lines.join('\n')}
};
`,
);
console.log(`${names.length} things`);
