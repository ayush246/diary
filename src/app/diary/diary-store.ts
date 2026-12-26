import { computed, Injectable, signal } from '@angular/core';
import { Backup, mergeTexts } from './backup';
import { mergeSketches } from './sketch';
import { Entry, Lock, Vault } from './vault';

const LOCK = 'diary.lock';
const SEALED = 'diary.sealed.';
const DAMAGED = 'diary.damaged.';
/** Entries written before the diary had a lock. */
const PLAIN = 'diary.entry.';

export const MIN_PASSCODE = 8;

export const dateKey = (date: Date) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');

const keysWith = (prefix: string) =>
  Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((key) =>
    key.startsWith(prefix),
  );

/** new: no passcode yet. broken: entries exist, but what is needed to unlock them is gone. */
export type LockState = 'new' | 'set' | 'broken' | 'unsupported';

export interface Restored {
  /** Days that were added or gained text or drawings. */
  days: number;
  /** Records in the backup that could not be read. */
  unreadable: number;
}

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

  get unsaved() {
    return this.waiting.size > 0;
  }

  lockState(): LockState {
    // Browsers offer encryption only on https and localhost.
    if (!globalThis.crypto?.subtle) return 'unsupported';
    try {
      if (this.readLock()) return 'set';
      return localStorage.getItem(LOCK) || keysWith(SEALED).length ? 'broken' : 'new';
    } catch {
      return 'unsupported';
    }
  }

  private readLock(): Lock | null {
    try {
      const lock = JSON.parse(localStorage.getItem(LOCK) ?? 'null') as Lock | null;
      return lock?.version === 1 && lock.salt && lock.iv && lock.wrapped ? lock : null;
    } catch {
      return null;
    }
  }

  /** Sets the first passcode. Returns false if another tab has set one meanwhile. */
  async create(passcode: string): Promise<boolean> {
    const { lock, vault } = await Vault.create(passcode);
    // Replacing an existing lock would make everything sealed with it unreadable.
    if (this.lockState() !== 'new') return false;
    localStorage.setItem(LOCK, JSON.stringify(lock));
    this.vault.set(vault);
    return true;
  }

  async unlock(passcode: string): Promise<boolean> {
    const lock = this.readLock();
    const vault = lock && (await Vault.open(lock, passcode));
    if (vault) this.vault.set(vault);
    return !!vault;
  }

  async changePasscode(current: string, next: string): Promise<boolean> {
    const lock = this.readLock();
    const changed = lock && (await Vault.changePasscode(lock, current, next));
    if (!changed) return false;
    localStorage.setItem(LOCK, JSON.stringify(changed));
    return this.unlock(next);
  }

  /** Forgets the key. Call flush() first. */
  lock() {
    this.vault.set(null);
  }

  /** Decrypts everything. The diary must be unlocked. */
  async load(): Promise<Map<string, Entry>> {
    const vault = this.vault()!;
    const entries = new Map<string, Entry>();
    await Promise.all(
      keysWith(SEALED).map(async (key) => {
        const name = key.slice(SEALED.length);
        const record = localStorage.getItem(key)!;
        try {
          const entry = await vault.unseal(name, record);
          entries.set(entry.date, entry);
        } catch {
          // Set aside, so that writing on that day again cannot overwrite it.
          this.setAside(name, record);
        }
      }),
    );
    this.damaged.set(keysWith(DAMAGED).length);
    await this.sealPlainEntries(vault, entries);
    return entries;
  }

  private setAside(name: string, record: string): boolean {
    try {
      localStorage.setItem(`${DAMAGED}${name}.${Date.now()}`, record);
      localStorage.removeItem(SEALED + name);
      return true;
    } catch {
      this.failed.set(true);
      return false;
    }
  }

  /** The whole diary, still encrypted. The diary must be unlocked, or older entries could be missed. */
  async backup(): Promise<Backup | null> {
    const lock = this.readLock();
    if (!lock || this.locked() || !(await this.flush())) return null;
    const entries: Record<string, string> = {};
    for (const key of keysWith(SEALED)) {
      entries[key.slice(SEALED.length)] = localStorage.getItem(key)!;
    }
    return { format: 'diary-backup', version: 1, created: new Date().toISOString(), lock, entries };
  }

  /**
   * Adds the days of a backup to this diary. If there is no working diary here, the backup's
   * lock is taken over and the diary is unlocked. Returns null when the passcode is wrong, and
   * throws when the browser cannot store the result.
   */
  async restore(backup: Backup, passcode: string): Promise<Restored | null> {
    const source = await Vault.open(backup.lock, passcode);
    if (!source) return null;
    const restored: Restored = { days: 0, unreadable: 0 };
    const entries: Entry[] = [];
    for (const [name, record] of Object.entries(backup.entries)) {
      try {
        entries.push(await source.unseal(name, record));
      } catch {
        restored.unreadable++;
      }
    }

    const adopting = this.lockState() !== 'set';
    const target = adopting ? source : this.vault();
    if (!target || !(await this.flush())) throw new Error('The diary is not ready');
    const replaced: [string, string | null][] = [];
    const put = (key: string, value: string) => {
      const before = localStorage.getItem(key);
      localStorage.setItem(key, value);
      replaced.push([key, before]);
    };
    try {
      if (adopting) put(LOCK, JSON.stringify(backup.lock));
      for (const entry of entries) {
        const { date } = entry;
        const name = await target.nameOf(date);
        const record = localStorage.getItem(SEALED + name);
        const current = record && (await target.unseal(name, record).catch(() => null));
        if (record && !current && !this.setAside(name, record)) throw new Error('Storage is full');
        const merged = current ? { ...current } : entry;
        if (current) {
          merged.text = mergeTexts(current.text, entry.text);
          const sketches = mergeSketches(current.sketches ?? [], entry.sketches ?? []);
          if (sketches.length) merged.sketches = sketches;
          const same =
            merged.text === current.text && sketches.length === (current.sketches?.length ?? 0);
          if (same) continue;
        }
        put(SEALED + name, await target.seal(name, merged));
        restored.days++;
      }
    } catch (error) {
      // All or nothing: put back whatever was there.
      for (const [key, before] of replaced.reverse()) {
        if (before === null) localStorage.removeItem(key);
        else localStorage.setItem(key, before);
      }
      throw error;
    }
    if (adopting) this.vault.set(source);
    return restored;
  }

  /** Encrypts entries from before the lock, removing each only once its copy reads back. */
  private async sealPlainEntries(vault: Vault, entries: Map<string, Entry>) {
    for (const key of keysWith(PLAIN)) {
      const date = key.slice(PLAIN.length);
      if (!/^\d{4}-\d\d-\d\d$/.test(date)) continue;
      const plain = localStorage.getItem(key)!;
      const sealed = entries.get(date);
      const text = sealed ? mergeTexts(sealed.text, plain) : plain;
      const entry: Entry = { ...sealed, date, text };
      entries.set(date, entry);
      try {
        const name = await vault.nameOf(date);
        localStorage.setItem(SEALED + name, await vault.seal(name, entry));
        const copy = await vault.unseal(name, localStorage.getItem(SEALED + name)!);
        if (copy.text === text) localStorage.removeItem(key);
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
      for (const [date, entry] of [...this.waiting]) {
        const name = await vault.nameOf(date);
        if (entry.text || entry.sketches?.length) {
          localStorage.setItem(SEALED + name, await vault.seal(name, entry));
        } else localStorage.removeItem(SEALED + name);
        if (this.waiting.get(date) === entry) this.waiting.delete(date);
      }
      this.failed.set(false);
    } catch {
      this.failed.set(true);
    }
  }
}
