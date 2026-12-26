import { TestBed } from '@angular/core/testing';
import { Backup, mergeTexts, parseBackup } from './backup';
import { DiaryStore } from './diary-store';

const PASSCODE = 'pear tree river';

/** Enough of localStorage for the store, able to run full. */
class FakeStorage {
  readonly items = new Map<string, string>();
  capacity = Infinity;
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
    if (!this.items.has(key) && this.items.size >= this.capacity) throw new Error('full');
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}

let storage: FakeStorage;
const browser = () => {
  storage = new FakeStorage();
  vi.stubGlobal('localStorage', storage);
  return TestBed.runInInjectionContext(() => new DiaryStore());
};

async function diaryWith(entries: Record<string, string>, passcode = PASSCODE) {
  const store = browser();
  await store.create(passcode);
  for (const [date, text] of Object.entries(entries)) store.save({ date, text });
  await store.flush();
  return store;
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
    expect(storage.length).toBe(0);
    expect(await store.restore(backup, PASSCODE)).toEqual({ days: 2, unreadable: 0 });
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
    expect(await store.restore(backup, PASSCODE)).toEqual({ days: 2, unreadable: 0 });
    const expected = {
      '2026-12-01': 'one',
      '2026-12-02': 'two and more',
      '2026-12-03': 'new\n\nold',
    };
    expect(await textsOf(store)).toEqual(expected);
    expect(await store.restore(backup, PASSCODE)).toEqual({ days: 0, unreadable: 0 });
    store.lock();
    expect(await store.unlock('other words')).toBe(true);
  });

  it('leaves everything as it was when storage runs out', async () => {
    const old = await diaryWith({ '2026-12-01': 'one', '2026-12-02': 'two' });
    const backup = throughFile(await old.backup());
    const store = browser();
    storage.capacity = 2;
    await expect(store.restore(backup, PASSCODE)).rejects.toBeDefined();
    expect(storage.length).toBe(0);
    expect(store.locked()).toBe(true);
  });

  it('repairs a diary that lost its lock, keeping what was written since', async () => {
    const store = await diaryWith({ '2026-12-01': 'one' });
    const backup = throughFile(await store.backup());
    store.save({ date: '2026-12-02', text: 'later' });
    await store.flush();
    store.lock();
    storage.removeItem('diary.lock');
    expect(store.lockState()).toBe('broken');
    expect(await store.restore(backup, PASSCODE)).toEqual({ days: 0, unreadable: 0 });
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
    expect(await store.restore(backup, PASSCODE)).toEqual({ days: 1, unreadable: 0 });
    expect((await store.load()).get(date)).toEqual({ date, text: 'words', sketches: [b, c, a] });
    store.save({ date, text: '', sketches: [] });
    await store.flush();
    expect((await store.load()).size).toBe(0);
  });

  it('skips damaged records', async () => {
    const store = await diaryWith({ '2026-12-01': 'one', '2026-12-02': 'two' });
    const backup = throughFile(await store.backup());
    backup.entries[Object.keys(backup.entries)[0]] = 'AAAA.AAAA';
    expect(await browser().restore(backup, PASSCODE)).toEqual({ days: 1, unreadable: 1 });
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
