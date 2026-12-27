import { packBackup, openBackup, mediaFile } from './backup-file';
import type { Backup } from './backup';
import { layOut, withoutPage } from './layout';
import { boundsOf, covers, findRoom, fitted, Media, mergeMedia, printOf } from './media';
import { PAGE_H, PAGE_W } from './page-size';

const DATE = '2026-12-26';
const ID = 'ab'.repeat(16);
const photo = (change: Partial<Media> = {}): Media => ({
  id: ID,
  kind: 'photo',
  type: 'image/jpeg',
  previewType: 'image/jpeg',
  page: 0,
  x: 400,
  y: 300,
  width: 200,
  aspect: 1.5,
  angle: 0,
  style: 'tape',
  ...change,
});
const words = (count: number) => Array.from({ length: count }, () => 'river').join(' ');

describe('prints', () => {
  it('leaves room for a caption', () => {
    expect(printOf(photo({ caption: 'Us' })).height).toBeGreaterThan(printOf(photo()).height);
  });

  it('knows which points a turned print covers', () => {
    const turned = photo({ angle: Math.PI / 2, aspect: 3 });
    expect(covers(turned, 400, 390)).toBe(true);
    expect(covers(turned, 490, 300)).toBe(false);
  });

  it('keeps prints on the page, whatever their size and angle', () => {
    for (const change of [{ x: -300, y: 9000 }, { width: 5000 }, { width: 900, angle: 0.8 }]) {
      const { x, y, width, height } = boundsOf(fitted(photo(change)));
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(100);
      expect(x + width).toBeLessThanOrEqual(PAGE_W);
      expect(y + height).toBeLessThanOrEqual(PAGE_H);
    }
  });

  it('finds room on the next page when a page is full', () => {
    const full = { x: 0, y: 0, width: PAGE_W, height: PAGE_H };
    expect(findRoom(photo(), (page) => (page ? [] : [full])).page).toBe(1);
  });

  it('merges without doubling', () => {
    const other = photo({ id: 'cd'.repeat(16) });
    expect(mergeMedia([photo()], [photo({ x: 1 }), other])).toEqual([photo(), other]);
  });
});

describe('writing around prints', () => {
  it('never runs under a print', () => {
    for (const x of [130, 280, 430]) {
      const { glyphs, text } = layOut(DATE, words(80), undefined, [], [photo({ x })]);
      const box = boundsOf(photo({ x }));
      const under = glyphs.filter(
        (glyph) =>
          glyph.page === 0 &&
          glyph.cluster.trim() &&
          glyph.x < box.x + box.width &&
          glyph.x + glyph.width > box.x &&
          glyph.y > box.y &&
          glyph.y < box.y + box.height,
      );
      expect(under).toEqual([]);
      expect(text).toBe(words(80));
      expect(glyphs.filter(({ key, cluster }) => key >= 0 && cluster === 'v').length).toBe(80);
    }
  });

  it('has a page for a print even without writing', () => {
    expect(layOut(DATE, '', undefined, [], [photo({ page: 1 })]).pages).toBe(2);
  });

  it('takes prints away with their page and moves later ones up', () => {
    const later = photo({ id: 'cd'.repeat(16), page: 1 });
    const entry = layOut(DATE, 'Hello', undefined, [], [photo(), later]);
    expect(withoutPage(entry, 0).media.map(({ id, page }) => [id, page])).toEqual([[later.id, 0]]);
  });
});

describe('backup files', () => {
  const backup: Backup = {
    format: 'diary-backup',
    version: 1,
    created: '2026-12-26T10:00:00.000Z',
    lock: { version: 1, iterations: 600_000, salt: 'AAAA', iv: 'AAAA', wrapped: 'AAAA' },
    entries: {},
    media: [`${ID}.f`, `${ID}.p`],
  };
  const bytes: Record<string, Uint8Array<ArrayBuffer>> = {
    [`${ID}.f`]: new Uint8Array([10, 1, 2, 10]),
    [`${ID}.p`]: new Uint8Array([3, 4]),
  };
  const read = async (name: string) => bytes[name] ?? null;

  it('carries photos inside a downloaded backup', async () => {
    const file = new File([await packBackup(backup, read)], 'diary-backup.diary');
    const open = await openBackup([file]);
    expect(open).not.toBeNull();
    for (const name in bytes) expect(await open!.media(name)).toEqual(bytes[name]);
    expect(await open!.media('other.f')).toBeNull();
  });

  it('finds photos next to the newest backup in a folder', async () => {
    const old = { ...backup, created: '2026-12-01T10:00:00.000Z' };
    const open = await openBackup([
      new File([JSON.stringify(backup)], 'new.json'),
      new File([JSON.stringify(old)], 'old.json'),
      new File([bytes[`${ID}.f`]], mediaFile('0f', `${ID}.f`)),
    ]);
    expect(open?.file.name).toBe('new.json');
    expect(await open!.media(`${ID}.f`)).toEqual(bytes[`${ID}.f`]);
    expect(await open!.media(`${ID}.p`)).toBeNull();
  });
});
