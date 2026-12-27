import { TestBed } from '@angular/core/testing';
import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { Backup, mergeTexts, parseBackup } from './backup';
import { DiaryStore } from './diary-store';
import type { Media } from './media';

const PASSCODE = 'pear tree river';

/** Enough of localStorage for the store. */
class FakeStorage {
  readonly items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}

/** Another visit to the same browser. */
const visit = () => TestBed.runInInjectionContext(() => new DiaryStore());

const browser = () => {
  vi.stubGlobal('localStorage', new FakeStorage());
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  return visit();
};

const stored = (store: DiaryStore) => store.records.all('diary.');

async function diaryWith(entries: Record<string, string>, passcode = PASSCODE) {
  const store = browser();
  await store.create(passcode);
  for (const [date, text] of Object.entries(entries)) store.save({ date, text });
  await store.flush();
  return store;
}

/** Lets a number of records be stored, and no more. */
function fullAfter(records: number) {
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    if (records-- <= 0) throw new Error('full');
    return put.apply(this, args);
  });
}

/** Puts a diary back where it used to be kept. */
async function asBefore(store: DiaryStore) {
  const records = await stored(store);
  for (const [key, value] of records) localStorage.setItem(`diary.${key}`, value);
  await store.records.write(new Map([...records.keys()].map((key) => [`diary.${key}`, null])));
}

const textsOf = async (store: DiaryStore) =>
  Object.fromEntries([...(await store.load())].map(([date, entry]) => [date, entry.text]));

const throughFile = (backup: Backup | null) => parseBackup(JSON.stringify(backup))!;

describe('backups', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('restores into an empty browser with the passcode of the backup', async () => {
    const old = await diaryWith({ '2026-12-01': 'one', '2026-12-02': 'two' });
    const backup = throughFile(await old.backup());
    expect(JSON.stringify(backup)).not.toContain('2026-12-01');

    const store = browser();
    expect(await store.restore(backup, 'something else')).toBeNull();
    expect((await stored(store)).size).toBe(0);
    expect(await store.restore(backup, PASSCODE)).toEqual({ days: 2, unreadable: 0, missing: 0 });
    expect(await textsOf(store)).toEqual({
      '2026-12-01': 'one',
      '2026-12-02': 'two',
    });
    store.lock();
    expect(await store.unlock(PASSCODE)).toBe(true);
  });

  it('merges into another diary without losing anything', async () => {
    const old = await diaryWith({ '2026-12-01': 'one', '2026-12-02': 'two', '2026-12-03': 'old' });
    const backup = throughFile(await old.backup());
    const store = await diaryWith(
      { '2026-12-02': 'two and more', '2026-12-03': 'new' },
      'other words',
    );
    expect(await store.restore(backup, PASSCODE)).toEqual({ days: 2, unreadable: 0, missing: 0 });
    const expected = {
      '2026-12-01': 'one',
      '2026-12-02': 'two and more',
      '2026-12-03': 'new\n\nold',
    };
    expect(await textsOf(store)).toEqual(expected);
    expect(await store.restore(backup, PASSCODE)).toEqual({ days: 0, unreadable: 0, missing: 0 });
    store.lock();
    expect(await store.unlock('other words')).toBe(true);
  });

  it('leaves everything as it was when storage runs out', async () => {
    const old = await diaryWith({ '2026-12-01': 'one', '2026-12-02': 'two' });
    const backup = throughFile(await old.backup());
    const store = browser();
    fullAfter(2);
    await expect(store.restore(backup, PASSCODE)).rejects.toBeDefined();
    vi.restoreAllMocks();
    expect((await stored(store)).size).toBe(0);
    expect(store.locked()).toBe(true);
  });

  it('repairs a diary that lost its lock, keeping what was written since', async () => {
    const store = await diaryWith({ '2026-12-01': 'one' });
    const backup = throughFile(await store.backup());
    store.save({ date: '2026-12-02', text: 'later' });
    await store.flush();
    store.lock();
    await store.records.write(new Map([['diary.lock', null]]));
    expect(await store.lockState()).toBe('broken');
    expect(await store.restore(backup, PASSCODE)).toEqual({ days: 0, unreadable: 0, missing: 0 });
    expect((await store.load()).get('2026-12-02')?.text).toBe('later');
  });

  it('stores drawings, and merges them stroke by stroke', async () => {
    const [a, b, c] = ['AAAA', 'BBBB', 'CCCC'].map((path) => ({ page: 0, ink: 0, path }));
    const date = '2026-12-05';
    const store = await diaryWith({});
    store.save({ date, text: '', sketches: [a, b] });
    const backup = throughFile(await store.backup());
    store.save({ date, text: 'words', sketches: [b, c] });
    await store.flush();
    expect(await store.restore(backup, PASSCODE)).toEqual({ days: 1, unreadable: 0, missing: 0 });
    expect((await store.load()).get(date)).toEqual({ date, text: 'words', sketches: [b, c, a] });
    store.save({ date, text: '', sketches: [] });
    await store.flush();
    expect((await store.load()).size).toBe(0);
  });

  it('skips damaged records', async () => {
    const store = await diaryWith({ '2026-12-01': 'one', '2026-12-02': 'two' });
    const backup = throughFile(await store.backup());
    backup.entries[Object.keys(backup.entries)[0]] = 'AAAA.AAAA';
    expect(await browser().restore(backup, PASSCODE)).toEqual({
      days: 1,
      unreadable: 1,
      missing: 0,
    });
  });

  it('rejects files that are not backups', async () => {
    const good = throughFile(await (await diaryWith({ '2026-12-01': 'one' })).backup());
    for (const bad of [
      null,
      [],
      { ...good, format: 'x' },
      { ...good, lock: { ...good.lock, iterations: 1e12 } },
      { ...good, entries: { '../x': 'y' } },
    ]) {
      expect(parseBackup(JSON.stringify(bad))).toBeNull();
    }
    expect(parseBackup('not json')).toBeNull();
  });

  it('keeps the fuller of two versions, or both', () => {
    expect(mergeTexts('a b', 'a')).toBe('a b');
    expect(mergeTexts('a', 'a b')).toBe('a b');
    expect(mergeTexts('a', 'b')).toBe('a\n\nb');
  });
});

describe('storage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('moves a diary out of localStorage', async () => {
    const old = await diaryWith({ '2026-12-01': 'one', '2026-12-02': 'two' });
    await asBefore(old);
    localStorage.setItem('diary.theme', 'field');
    expect(localStorage.length).toBe(4);

    const store = visit();
    expect(await store.lockState()).toBe('set');
    expect([...(localStorage as unknown as FakeStorage).items.keys()]).toEqual(['diary.theme']);
    expect(await store.unlock(PASSCODE)).toBe(true);
    expect(await textsOf(store)).toEqual({ '2026-12-01': 'one', '2026-12-02': 'two' });
  });

  it('leaves localStorage alone when the move fails, and tries again', async () => {
    await asBefore(await diaryWith({ '2026-12-01': 'one', '2026-12-02': 'two' }));
    fullAfter(1);
    const store = visit();
    expect(await store.lockState()).toBe('unsupported');
    expect(localStorage.length).toBe(3);
    vi.restoreAllMocks();
    expect(await store.lockState()).toBe('set');
    await store.unlock(PASSCODE);
    expect(await textsOf(store)).toEqual({ '2026-12-01': 'one', '2026-12-02': 'two' });
  });

  it('merges what an older tab wrote after the move', async () => {
    const old = await diaryWith({ '2026-12-01': 'from the old tab' });
    const [sealed] = await old.records.all('diary.sealed.');
    old.save({ date: '2026-12-01', text: 'from the new tab' });
    await old.flush();
    localStorage.setItem(`diary.sealed.${sealed[0]}`, sealed[1]);

    const store = visit();
    await store.unlock(PASSCODE);
    const expected = { '2026-12-01': 'from the new tab\n\nfrom the old tab' };
    expect(await textsOf(store)).toEqual(expected);
    expect(await textsOf(store)).toEqual(expected);
    expect(localStorage.length).toBe(0);
    expect(store.damaged()).toBe(0);
  });

  it('encrypts entries from before the lock', async () => {
    const store = await diaryWith({ '2026-12-01': 'one' });
    localStorage.setItem('diary.entry.2026-12-01', 'plain');
    expect(await textsOf(store)).toEqual({ '2026-12-01': 'one\n\nplain' });
    expect(localStorage.length).toBe(0);
  });

  it('sets damaged records aside without losing them', async () => {
    const store = await diaryWith({ '2026-12-01': 'one' });
    const [[name]] = await store.records.all('diary.sealed.');
    await store.records.write(new Map([[`diary.sealed.${name}`, 'AAAA.AAAA']]));
    expect((await store.load()).size).toBe(0);
    expect(store.damaged()).toBe(1);
    expect([...(await store.records.all('diary.damaged.')).values()]).toEqual(['AAAA.AAAA']);
  });

  it('keeps unsaved text until there is room again', async () => {
    const store = await diaryWith({});
    fullAfter(0);
    store.save({ date: '2026-12-01', text: 'one' });
    expect(await store.flush()).toBe(false);
    expect(store.unsaved).toBe(true);
    vi.restoreAllMocks();
    store.save({ date: '2026-12-01', text: 'one more' });
    expect(await store.flush()).toBe(true);
    expect(await textsOf(store)).toEqual({ '2026-12-01': 'one more' });
  });
});

describe('photos and videos', () => {
  const id = 'ab'.repeat(16);
  const files = { f: new Uint8Array([1, 2, 3, 4]), p: new Uint8Array([5, 6]) };
  const media: Media = {
    id,
    kind: 'photo',
    type: 'image/jpeg',
    previewType: 'image/jpeg',
    page: 0,
    x: 300,
    y: 300,
    width: 200,
    aspect: 1,
    angle: 0,
    style: 'tape',
  };
  const withPhoto = async () => {
    const store = await diaryWith({});
    await store.addMedia(id, files);
    store.save({ date: '2026-12-26', text: '', media: [media] });
    await store.flush();
    return store;
  };

  it('are stored encrypted and come back', async () => {
    const store = await withPhoto();
    expect((await store.load()).get('2026-12-26')?.media).toEqual([media]);
    expect(await store.readMedia(id, 'f')).toEqual(files.f);
    const sealed = await store.sealedMedia(`${id}.f`);
    expect(sealed!.length).toBeGreaterThan(files.f.length);
    expect(await store.readMedia('cd'.repeat(16), 'f')).toBeNull();
  });

  it('are refused while the diary is locked', async () => {
    const store = await withPhoto();
    store.lock();
    await expect(store.addMedia('cd'.repeat(16), files)).rejects.toThrow();
    expect(await store.readMedia(id, 'f')).toBeNull();
  });

  it('are gone once dropped', async () => {
    const store = await withPhoto();
    await store.dropMedia([id]);
    expect(await store.sealedMedia(`${id}.f`)).toBeNull();
    expect(await store.sealedMedia(`${id}.p`)).toBeNull();
  });

  it('are cleared out a day after they left the pages, and not before', async () => {
    const store = await withPhoto();
    store.save({ date: '2026-12-26', text: 'No photo' });
    await store.flush();
    await store.load();
    expect(await store.readMedia(id, 'f')).toEqual(files.f);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 25 * 3_600_000);
    await store.load();
    expect(await store.readMedia(id, 'f')).toBeNull();
  });

  it('move to a diary with another passcode, and missing files are counted', async () => {
    const from = await withPhoto();
    const backup = throughFile(await from.backup());
    const kept = new Map<string, Uint8Array<ArrayBuffer> | null>();
    for (const name of backup.media!) kept.set(name, await from.sealedMedia(name));

    const target = await diaryWith({ '2026-12-20': 'Mine' }, 'another passcode');
    expect(await target.restore(backup, PASSCODE)).toMatchObject({ missing: 1 });
    const restored = await target.restore(backup, PASSCODE, async (name) => kept.get(name) ?? null);
    expect(restored).toMatchObject({ missing: 0 });
    expect(await target.readMedia(id, 'f')).toEqual(files.f);
    expect(await target.readMedia(id, 'p')).toEqual(files.p);
  });
});
