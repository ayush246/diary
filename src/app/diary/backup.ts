import { mergeSketches } from './sketch';
import type { Entry, Lock } from './vault';

/** A diary as a file. The entries stay encrypted exactly as they are stored. */
export interface Backup {
  format: 'diary-backup';
  version: 1;
  created: string;
  lock: Lock;
  entries: Record<string, string>;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Reads a backup file, or returns null when it is not one. The content is not trusted. */
export function parseBackup(content: string): Backup | null {
  let data: Partial<Backup> | null;
  try {
    data = JSON.parse(content) as Partial<Backup> | null;
  } catch {
    return null;
  }
  if (data?.format !== 'diary-backup' || data.version !== 1) return null;
  const { lock, entries } = data;
  const validLock =
    lock?.version === 1 &&
    Number.isInteger(lock.iterations) &&
    lock.iterations > 0 &&
    // Far more than the diary uses. A larger number could only hang the browser.
    lock.iterations <= 10_000_000 &&
    [lock.salt, lock.iv, lock.wrapped].every(
      (part) => typeof part === 'string' && BASE64.test(part),
    );
  if (!validLock || !entries || typeof entries !== 'object') return null;
  const validEntries = Object.entries(entries).every(
    ([name, record]) => /^[0-9a-f]{32}$/.test(name) && typeof record === 'string',
  );
  return validEntries ? (data as Backup) : null;
}

/** Combines two versions of a day without losing words from either. */
export function mergeTexts(current: string, restored: string): string {
  if (current.includes(restored)) return current;
  if (restored.includes(current)) return restored;
  return `${current}\n\n${restored}`;
}

/** Combines two versions of a day. Returns the current one itself when the other adds nothing. */
export function mergeEntries(current: Entry, other: Entry): Entry {
  const text = mergeTexts(current.text, other.text);
  const sketches = mergeSketches(current.sketches ?? [], other.sketches ?? []);
  if (text === current.text && sketches.length === (current.sketches?.length ?? 0)) return current;
  return { date: current.date, text, ...(sketches.length ? { sketches } : {}) };
}
