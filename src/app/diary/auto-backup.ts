import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Backup, parseBackup } from './backup';
import { dateKey, DiaryStore } from './diary-store';

/** Only some browsers can write to a folder, and TypeScript does not know these parts of it. */
interface Folder extends FileSystemDirectoryHandle {
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
}
interface FolderPicker {
  showDirectoryPicker(options: { id: string; mode: 'readwrite' }): Promise<Folder>;
}

interface Settings {
  /** Tells apart the files of several browsers that back up to one folder. */
  id: string;
  /** Missing while automatic backups are off. */
  folder?: Folder;
  /** The latest backup: its file, when it was checked or written, and what was in it. */
  file?: string;
  time?: number;
  print?: string;
}

/** paused: the browser wants to be asked again. failed: the folder could not be written to. */
export type AutoBackupState = 'off' | 'on' | 'paused' | 'failed';

const SETTINGS = 'diary.autobackup';
/** While writing, the backup is at most this far behind. */
const DELAY = 2 * 60_000;
const DAILY = 14;

const isMine = (name: string, id: string) =>
  /^diary-\d{4}-\d\d-\d\d-[0-9a-f]+\.json$/.test(name) && name.endsWith(`-${id}.json`);

/**
 * Which backups are no longer needed. Kept are the latest ones, and the last of every month,
 * so that a mistake noticed late can still be undone. Files of anyone else are left alone.
 */
export function outdated(names: string[], id: string): string[] {
  const mine = names
    .filter((name) => isMine(name, id))
    .sort()
    .reverse();
  const month = (name: string) => name.slice(0, 'diary-0000-00'.length);
  return mine.filter((name, i) => i >= DAILY && month(name) === month(mine[i - 1]));
}

async function fingerprint({ lock, entries }: Backup): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([lock, entries]));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Keeps encrypted copies of the diary in a folder of the user's choice. */
@Injectable({ providedIn: 'root' })
export class AutoBackup {
  private readonly store = inject(DiaryStore);
  private readonly settings = signal<Settings | null>(null);

  readonly supported = 'showDirectoryPicker' in globalThis;
  readonly state = signal<AutoBackupState>('off');
  readonly folder = computed(() => this.settings()?.folder?.name ?? '');
  readonly last = computed(() => this.settings()?.time);

  private timer?: ReturnType<typeof setTimeout>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor() {
    effect(() => {
      if (!this.store.saves() || this.store.locked()) return;
      if (untracked(this.state) === 'off') return;
      this.timer ??= setTimeout(() => void this.now(), DELAY);
    });
  }

  /** Lets the user pick the folder. Must be called from a click. */
  async choose(): Promise<void> {
    let folder: Folder;
    try {
      folder = await (globalThis as unknown as FolderPicker).showDirectoryPicker({
        id: 'diary-backup',
        mode: 'readwrite',
      });
    } catch (error) {
      // Closing the picker without choosing is not a problem.
      if ((error as Error).name === 'AbortError') return;
      throw error;
    }
    const id =
      this.settings()?.id ??
      (await this.store.records.get<Settings>(SETTINGS))?.id ??
      crypto.randomUUID().slice(0, 8);
    await this.remember({ id, folder });
    this.state.set('on');
    await this.now();
  }

  async turnOff(): Promise<void> {
    this.cancelTimer();
    await this.queue;
    await this.remember({ id: this.settings()!.id });
    this.state.set('off');
  }

  /**
   * Picks up again after unlocking, soon enough after a click or key press that the browser
   * lets it ask for the folder. Also catches up on changes that were not backed up in time.
   */
  async resume(): Promise<void> {
    try {
      const settings = (await this.store.records.get<Settings>(SETTINGS)) ?? null;
      this.settings.set(settings);
      if (!settings?.folder) return this.state.set('off');
      if ((await settings.folder.queryPermission({ mode: 'readwrite' })) !== 'granted') {
        const answer = await settings.folder.requestPermission({ mode: 'readwrite' });
        if (answer !== 'granted') return this.state.set('paused');
      }
    } catch {
      // The browser refuses to ask when the last click is too long ago.
      return this.state.set('paused');
    }
    this.state.set('on');
    await this.now();
  }

  /** Backs up the diary as it is now. The diary must be unlocked. */
  async now(): Promise<void> {
    this.cancelTimer();
    if (this.state() === 'off') return;
    const backup = await this.store.backup().catch(() => null);
    if (backup) await this.save(backup);
  }

  /** Takes the last copy before the diary locks. Writing it can then finish afterwards. */
  async beforeLock(): Promise<void> {
    this.cancelTimer();
    if (this.state() === 'off') return;
    const backup = await this.store.backup().catch(() => null);
    if (backup) void this.save(backup);
  }

  private save(backup: Backup): Promise<void> {
    const saved = this.queue.then(() => this.write(backup));
    this.queue = saved;
    return saved;
  }

  private async write(backup: Backup): Promise<void> {
    const settings = this.settings();
    if (!settings?.folder) return;
    const { folder, id } = settings;
    try {
      if ((await folder.queryPermission({ mode: 'readwrite' })) !== 'granted') {
        return this.state.set('paused');
      }
      const print = await fingerprint(backup);
      const time = Date.now();
      if (print === settings.print && (await this.exists(folder, settings.file!))) {
        await this.remember({ ...settings, time });
        return this.state.set('on');
      }
      const file = `diary-${dateKey(new Date())}-${id}.json`;
      await this.writeFile(folder, file, backup);
      await this.remember({ id, folder, file, time, print });
      this.state.set('on');
      await this.tidy(folder, id).catch(() => {});
    } catch {
      this.state.set('failed');
    }
  }

  private async writeFile(folder: Folder, file: string, backup: Backup): Promise<void> {
    const handle = await folder.getFileHandle(file, { create: true });
    // The file is replaced only when this is closed, so a crash can't leave half a backup.
    const writable = await handle.createWritable();
    try {
      await writable.write(JSON.stringify(backup));
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => {});
      throw error;
    }
  }

  /**
   * Makes every backup hold a day only as it is stored now, or not at all if it is gone.
   * Resolves to whether that worked for all of them.
   */
  async purge(date: string): Promise<boolean> {
    const { name, record } = await this.store.recordOf(date);
    const cleared = this.queue.then(() => this.clear(name, record).catch(() => false));
    this.queue = cleared;
    const done = await cleared;
    await this.now();
    return done && this.state() === 'on';
  }

  private async clear(name: string, record?: string): Promise<boolean> {
    const { folder, id } = this.settings() ?? {};
    if (!folder || !id) return false;
    if ((await folder.queryPermission({ mode: 'readwrite' })) !== 'granted') return false;
    const files: string[] = [];
    for await (const file of folder.keys()) if (isMine(file, id)) files.push(file);
    let all = true;
    for (const file of files) {
      const content = await (await (await folder.getFileHandle(file)).getFile()).text();
      const backup = parseBackup(content);
      if (!backup) all = false;
      else if (Object.hasOwn(backup.entries, name) && backup.entries[name] !== record) {
        if (record) backup.entries[name] = record;
        else delete backup.entries[name];
        await this.writeFile(folder, file, backup);
      }
    }
    return all;
  }

  private async exists(folder: Folder, file: string): Promise<boolean> {
    try {
      const found = await (await folder.getFileHandle(file)).getFile();
      return found.size > 0;
    } catch {
      return false;
    }
  }

  private async tidy(folder: Folder, id: string) {
    const names: string[] = [];
    for await (const name of folder.keys()) names.push(name);
    for (const name of outdated(names, id)) await folder.removeEntry(name);
  }

  private async remember(settings: Settings) {
    await this.store.records.write(new Map([[SETTINGS, settings]]));
    this.settings.set(settings);
  }

  private cancelTimer() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
