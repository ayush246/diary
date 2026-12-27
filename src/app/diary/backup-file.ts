import { Backup, parseBackup } from './backup';

export type MediaSource = (name: string) => Promise<Uint8Array<ArrayBuffer> | null>;

/**
 * Packs a backup into one file. Without photos that is plain JSON. With photos, the JSON is the
 * first line and also says how long each photo is; the photos follow it, one after the other.
 */
export async function packBackup(backup: Backup, media: MediaSource): Promise<Blob> {
  if (!backup.media?.length)
    return new Blob([JSON.stringify(backup)], { type: 'application/json' });
  const parts: Blob[] = [];
  const sizes: number[] = [];
  const names: string[] = [];
  for (const name of backup.media) {
    const bytes = await media(name);
    if (!bytes) continue;
    names.push(name);
    sizes.push(bytes.length);
    // The browser may keep blobs on disk, so not every photo has to fit in memory.
    parts.push(new Blob([bytes]));
  }
  const head = JSON.stringify({ ...backup, media: names, sizes });
  return new Blob([`${head}\n`, ...parts], { type: 'application/octet-stream' });
}

export interface OpenBackup {
  backup: Backup;
  /** The file the days came from. */
  file: File;
  media: MediaSource;
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

async function firstLine(file: File): Promise<{ text: string; end: number } | null> {
  const step = 1 << 20;
  const chunks: Uint8Array[] = [];
  for (let at = 0; at < file.size; at += step) {
    const chunk = await bytesOf(file.slice(at, at + step));
    const stop = chunk.indexOf(10);
    chunks.push(stop < 0 ? chunk : chunk.subarray(0, stop));
    if (stop >= 0) return { text: await new Blob(chunks as BlobPart[]).text(), end: at + stop + 1 };
  }
  return { text: await new Blob(chunks as BlobPart[]).text(), end: file.size };
}

/**
 * Opens the newest backup among some files, such as a whole backup folder. Photos come from the
 * backup itself or from the files next to it.
 */
export async function openBackup(files: File[]): Promise<OpenBackup | null> {
  const loose = new Map<string, File>();
  let newest: (Omit<OpenBackup, 'media'> & { end: number }) | null = null;
  for (const file of files) {
    const name = mediaNameIn(file.name);
    if (name) {
      loose.set(name, file);
      continue;
    }
    if (!/\.(json|diary)$/i.test(file.name)) continue;
    const head = await firstLine(file);
    const backup = head && parseBackup(head.text);
    // Hand-edited JSON may be spread over several lines.
    const found = backup ?? (file.size < 1 << 26 ? parseBackup(await file.text()) : null);
    if (found && (!newest || found.created > newest.backup.created)) {
      newest = { backup: found, file, end: backup ? head.end : file.size };
    }
  }
  if (!newest) return null;
  const { backup, file, end } = newest;
  const inside = new Map<string, Blob>();
  let at = end;
  backup.sizes?.forEach((size, i) => {
    if (at + size <= file.size) inside.set(backup.media![i], file.slice(at, at + size));
    at += size;
  });
  return {
    backup,
    file,
    media: async (name) => {
      const blob = inside.get(name) ?? loose.get(name);
      return blob ? bytesOf(blob) : null;
    },
  };
}

/** Photos lie next to the automatic backups as separate files, because they never change. */
export const mediaFile = (id: string, name: string) => `diary-media-${id}-${name}`;

export const mediaNameIn = (file: string) =>
  /^diary-media-[0-9a-f]+-([0-9a-f]{32}\.[fp])$/.exec(file)?.[1] ?? null;
