import { computed, Injectable, signal } from '@angular/core';
import { Backup, mergeEntries } from './backup';
import type { MediaSource } from './backup-file';
import { Changes, DAMAGED, LOCK, MEDIA, Records, RIVAL, SEALED } from './records';
import { Entry, Lock, Vault } from './vault';

/** Entries written before the diary had a lock. */
const PLAIN = 'diary.entry.';

export const MIN_PASSCODE = 8;

export const dateKey = (date: Date) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');

/** new: no passcode yet. broken: entries exist, but what is needed to unlock them is gone. */
export type LockState = 'new' | 'set' | 'broken' | 'unsupported';

export interface Restored {
  /** Days that were added or gained text or drawings. */
  days: number;
  /** Records in the backup that could not be read. */
  unreadable: number;
  /** Photos and videos whose files were not with the backup. */
  missing: number;
}

/** A photo or video as it is stored: in full, and small enough to paint on a page. */
export type Part = 'f' | 'p';

/** Files that no day refers to are only cleared out once they are this old. */
const LEFTOVER_AGE = 24 * 3600_000;

interface StoredFile {
  added: number;
  bytes: Uint8Array<ArrayBuffer>;
}

function readLock(stored: string | undefined): Lock | null {
  try {
    const lock = JSON.parse(stored ?? 'null') as Lock | null;
    return lock?.version === 1 && lock.salt && lock.iv && lock.wrapped ? lock : null;
  } catch {
    return null;
  }
}

/** Always new, so that nothing set aside earlier is overwritten. */
const asideKey = (name: string) => `${DAMAGED}${name}.${crypto.randomUUID()}`;

/** Keeps encrypted entries in this browser, one record per day. */
@Injectable({ providedIn: 'root' })
export class DiaryStore {
  /** True when the latest change could not be saved. */
  readonly failed = signal(false);
  /** Records that could not be decrypted. They are kept, but set aside. */
  readonly damaged = signal(0);
  private readonly vault = signal<Vault | null>(null);
  readonly locked = computed(() => !this.vault());

  private readonly waiting = new Map<string, Entry>();
  private saving?: Promise<void>;
  readonly records = new Records();
  /** Goes up whenever something has been stored. */
  readonly saves = signal(0);

  get unsaved() {
    return this.waiting.size > 0;
  }

  async lockState(): Promise<LockState> {
    // Browsers offer encryption only on https and localhost.
    if (!globalThis.crypto?.subtle) return 'unsupported';
    try {
      const lock = await this.records.get<string>(LOCK);
      if (readLock(lock)) return 'set';
      return lock || (await this.records.count(SEALED)) ? 'broken' : 'new';
    } catch {
      return 'unsupported';
    }
  }

  private async storedLock(): Promise<Lock | null> {
    return readLock(await this.records.get<string>(LOCK));
  }

  /** Sets the first passcode. Returns false if another tab has set one meanwhile. */
  async create(passcode: string): Promise<boolean> {
    const { lock, vault } = await Vault.create(passcode);
    // Replacing an existing lock would make everything sealed with it unreadable.
    if ((await this.lockState()) !== 'new') return false;
    if (!(await this.records.add(LOCK, JSON.stringify(lock)))) return false;
    this.vault.set(vault);
    return true;
  }

  async unlock(passcode: string): Promise<boolean> {
    const lock = await this.storedLock();
    const vault = lock && (await Vault.open(lock, passcode));
    if (vault) this.vault.set(vault);
    return !!vault;
  }

  async changePasscode(current: string, next: string): Promise<boolean> {
    const lock = await this.storedLock();
    const changed = lock && (await Vault.changePasscode(lock, current, next));
    if (!changed) return false;
    await this.records.write(new Map([[LOCK, JSON.stringify(changed)]]), 'strict');
    return this.unlock(next);
  }

  /** Forgets the key. Call flush() first. */
  lock() {
    this.vault.set(null);
  }

  /** Decrypts everything. The diary must be unlocked. */
  async load(): Promise<Map<string, Entry>> {
    // Asks the browser not to clear the diary when it runs short of space.
    void globalThis.navigator?.storage?.persist?.().catch(() => false);
    const vault = this.vault()!;
    const entries = new Map<string, Entry>();
    const changes: Changes = new Map();
    // Records that can't be read are set aside, so that writing on that day again cannot
    // overwrite them.
    const setAside = (key: string, name: string, record: string) =>
      changes.set(key, null).set(asideKey(name), record);
    await Promise.all(
      [...(await this.records.all(SEALED))].map(async ([name, record]) => {
        try {
          const entry = await vault.unseal(name, record);
          entries.set(entry.date, entry);
        } catch {
          setAside(SEALED + name, name, record);
        }
      }),
    );
    for (const [id, record] of await this.records.all(RIVAL)) {
      const [name] = id.split('.');
      try {
        const rival = await vault.unseal(name, record);
        const current = entries.get(rival.date);
        const merged = current ? mergeEntries(current, rival) : rival;
        changes.set(SEALED + name, await vault.seal(name, merged)).set(RIVAL + id, null);
        entries.set(rival.date, merged);
      } catch {
        setAside(RIVAL + id, name, record);
      }
    }
    try {
      await this.records.write(changes, 'strict');
    } catch {
      this.failed.set(true);
    }
    this.damaged.set(await this.records.count(DAMAGED));
    await this.sealPlainEntries(vault, entries);
    // While some days can't be read, nobody knows which files they need.
    if (!this.damaged()) await this.clearLeftovers(entries).catch(() => {});
    return entries;
  }

  // ---- Photos and videos ----

  /** Encrypts and stores the files of a photo or video. Throws when there is no room. */
  async addMedia(id: string, files: Record<Part, Uint8Array<ArrayBuffer>>): Promise<void> {
    const vault = this.vault();
    if (!vault) throw new Error('The diary is locked');
    const added = Date.now();
    const changes: Changes = new Map();
    for (const part of ['f', 'p'] as const) {
      const name = `${id}.${part}`;
      changes.set(MEDIA + name, { added, bytes: await vault.sealFile(name, files[part]) });
    }
    await this.records.write(changes, 'strict');
  }

  /** Resolves to null when the file is missing or damaged. */
  async readMedia(id: string, part: Part): Promise<Uint8Array<ArrayBuffer> | null> {
    const vault = this.vault();
    const name = `${id}.${part}`;
    const record = await this.sealedMedia(name);
    if (!vault || !record) return null;
    return vault.unsealFile(name, record).catch(() => null);
  }

  /** A file as it is stored, still encrypted. */
  readonly sealedMedia: MediaSource = async (name) =>
    (await this.records.get<StoredFile>(MEDIA + name))?.bytes ?? null;

  async dropMedia(ids: string[]): Promise<void> {
    const names = ids.flatMap((id) => [`${MEDIA}${id}.f`, `${MEDIA}${id}.p`]);
    await this.records.write(new Map(names.map((name) => [name, null])));
  }

  private async clearLeftovers(entries: Map<string, Entry>) {
    const used = new Set([...entries.values()].flatMap(({ media }) => media?.map(({ id }) => id)));
    const changes: Changes = new Map();
    for (const name of await this.records.names(MEDIA)) {
      if (used.has(name.split('.')[0])) continue;
      // It may have been added just now, in another tab.
      const file = await this.records.get<StoredFile>(MEDIA + name);
      if (file && Date.now() - file.added > LEFTOVER_AGE) changes.set(MEDIA + name, null);
    }
    await this.records.write(changes);
  }

  /** The whole diary, still encrypted. The diary must be unlocked, or older entries could be missed. */
  async backup(): Promise<Backup | null> {
    if (this.locked() || !(await this.flush())) return null;
    const lock = await this.storedLock();
    if (!lock) return null;
    const entries = Object.fromEntries(await this.records.all(SEALED));
    const media = await this.records.names(MEDIA);
    const created = new Date().toISOString();
    return {
      format: 'diary-backup',
      version: 1,
      created,
      lock,
      entries,
      ...(media.length ? { media } : {}),
    };
  }

  /**
   * Adds the days of a backup to this diary. If there is no working diary here, the backup's
   * lock is taken over and the diary is unlocked. Returns null when the passcode is wrong, and
   * throws when the browser cannot store the result.
   */
  async restore(
    backup: Backup,
    passcode: string,
    media: MediaSource = async () => null,
  ): Promise<Restored | null> {
    const source = await Vault.open(backup.lock, passcode);
    if (!source) return null;
    const restored: Restored = { days: 0, unreadable: 0, missing: 0 };
    const entries: Entry[] = [];
    for (const [name, record] of Object.entries(backup.entries)) {
      try {
        entries.push(await source.unseal(name, record));
      } catch {
        restored.unreadable++;
      }
    }

    const adopting = (await this.lockState()) !== 'set';
    const target = adopting ? source : this.vault();
    if (!target || !(await this.flush())) throw new Error('The diary is not ready');
    const changes: Changes = new Map();
    if (adopting) changes.set(LOCK, JSON.stringify(backup.lock));
    for (const entry of entries) {
      const name = await target.nameOf(entry.date);
      const record = await this.records.get<string>(SEALED + name);
      const current = record && (await target.unseal(name, record).catch(() => null));
      if (record && !current) changes.set(asideKey(name), record);
      const merged = current ? mergeEntries(current, entry) : entry;
      if (merged === current) continue;
      changes.set(SEALED + name, await target.seal(name, merged));
      restored.days++;
    }
    const added = await this.restoreMedia(source, target, entries, media, restored);
    try {
      await this.records.write(changes, 'strict');
    } catch (error) {
      await this.records.write(new Map(added.map((key) => [key, null]))).catch(() => {});
      throw error;
    }
    this.saves.update((saves) => saves + 1);
    if (adopting) this.vault.set(source);
    return restored;
  }

  /** Brings back files that are not here yet, one by one. Returns what was added. */
  private async restoreMedia(
    source: Vault,
    target: Vault,
    entries: Entry[],
    media: MediaSource,
    restored: Restored,
  ): Promise<string[]> {
    const present = new Set(await this.records.names(MEDIA));
    const added: string[] = [];
    try {
      for (const { id } of entries.flatMap((entry) => entry.media ?? [])) {
        let complete = true;
        for (const name of [`${id}.f`, `${id}.p`]) {
          if (present.has(name)) continue;
          const sealed = await media(name);
          const bytes = sealed && (await source.unsealFile(name, sealed).catch(() => null));
          if (!bytes) {
            complete = false;
            continue;
          }
          const file = { added: Date.now(), bytes: await target.sealFile(name, bytes) };
          await this.records.write(new Map([[MEDIA + name, file]]));
          added.push(MEDIA + name);
        }
        if (!complete) restored.missing++;
      }
    } catch (error) {
      await this.records.write(new Map(added.map((key) => [key, null]))).catch(() => {});
      throw error;
    }
    return added;
  }

  /** Encrypts entries from before the lock, removing each only once its copy reads back. */
  private async sealPlainEntries(vault: Vault, entries: Map<string, Entry>) {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!);
    for (const key of keys) {
      const date = key.slice(PLAIN.length);
      if (!key.startsWith(PLAIN) || !/^\d{4}-\d\d-\d\d$/.test(date)) continue;
      const plain: Entry = { date, text: localStorage.getItem(key)! };
      const sealed = entries.get(date);
      const entry = sealed ? mergeEntries(sealed, plain) : plain;
      entries.set(date, entry);
      try {
        const name = await vault.nameOf(date);
        await this.records.write(
          new Map([[SEALED + name, await vault.seal(name, entry)]]),
          'strict',
        );
        const copy = await vault.unseal(name, (await this.records.get<string>(SEALED + name))!);
        if (copy.text === entry.text) localStorage.removeItem(key);
      } catch {
        this.failed.set(true);
      }
    }
  }

  /** Saves right away. Changes made while a save is running are combined into the next one. */
  save(entry: Entry) {
    this.waiting.set(entry.date, entry);
    void this.flush();
  }

  /** How a day is stored, if it still is. The diary must be unlocked. */
  async recordOf(date: string): Promise<{ name: string; record?: string }> {
    const name = await this.vault()!.nameOf(date);
    return { name, record: await this.records.get<string>(SEALED + name) };
  }

  /** Resolves to whether everything written so far is stored. */
  async flush(): Promise<boolean> {
    while (this.waiting.size) {
      this.saving ??= this.writeWaiting().finally(() => (this.saving = undefined));
      await this.saving;
      if (this.failed()) return false;
    }
    return true;
  }

  private async writeWaiting() {
    const vault = this.vault();
    try {
      if (!vault) throw new Error('The diary is locked');
      const batch = [...this.waiting];
      const changes: Changes = new Map();
      for (const [date, entry] of batch) {
        const name = await vault.nameOf(date);
        const written = entry.text || entry.sketches?.length || entry.media?.length;
        changes.set(SEALED + name, written ? await vault.seal(name, entry) : null);
      }
      await this.records.write(changes);
      for (const [date, entry] of batch) {
        if (this.waiting.get(date) === entry) this.waiting.delete(date);
      }
      this.saves.update((saves) => saves + 1);
      this.failed.set(false);
    } catch {
      this.failed.set(true);
    }
  }
}
