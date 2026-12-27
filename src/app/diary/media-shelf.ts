import { inject, Injectable, signal } from '@angular/core';
import { DiaryStore } from './diary-store';
import type { Media } from './media';

const MOST = 40;

/** Keeps decrypted previews at hand for painting pages, for as long as the diary is open. */
@Injectable({ providedIn: 'root' })
export class MediaShelf {
  private readonly store = inject(DiaryStore);
  private readonly previews = new Map<string, ImageBitmap | null>();
  private readonly loading = new Set<string>();
  private visit = 0;
  /** Goes up whenever a preview has arrived. */
  readonly arrived = signal(0);

  /** Null when the file is missing, undefined while it is on its way. */
  preview(media: Media): ImageBitmap | null | undefined {
    const found = this.previews.get(media.id);
    if (found !== undefined) {
      // Whatever was used last is let go of last.
      this.previews.delete(media.id);
      this.previews.set(media.id, found);
    } else void this.load(media);
    return found;
  }

  private async load({ id, previewType }: Media) {
    if (this.loading.has(id) || this.store.locked()) return;
    this.loading.add(id);
    const visit = this.visit;
    const bytes = await this.store.readMedia(id, 'p').catch(() => null);
    const image =
      bytes &&
      (await createImageBitmap(new Blob([bytes], { type: previewType })).catch(() => null));
    if (visit !== this.visit) return image?.close();
    this.loading.delete(id);
    this.previews.set(id, image);
    for (const [old, picture] of this.previews) {
      if (this.previews.size <= MOST) break;
      this.previews.delete(old);
      picture?.close();
    }
    this.arrived.update((count) => count + 1);
  }

  /** Lets go of every picture, because the diary locks. */
  clear() {
    this.visit++;
    for (const picture of this.previews.values()) picture?.close();
    this.previews.clear();
    this.loading.clear();
  }

  /** A picture as a JPEG in base64, for the language model. */
  async forModel(media: Media): Promise<string | null> {
    const bytes = await this.store.readMedia(media.id, 'p').catch(() => null);
    if (!bytes) return null;
    const image = await createImageBitmap(new Blob([bytes], { type: media.previewType }));
    const scale = Math.min(1, 640 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
  }
}
