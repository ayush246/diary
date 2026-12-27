import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChildren,
  effect,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { DiaryStore } from './diary-store';
import { headingFor } from './layout';
import { MediaViewer, Shown, VIEWER_SIZE } from './media-viewer';

/** All photos and videos of the diary, newest first. Closes with the one to turn to. */
@Component({
  selector: 'app-album-dialog',
  imports: [MatButtonModule, MatDialogModule, MatIconModule],
  template: `
    <h2 mat-dialog-title>Photo album</h2>
    <mat-dialog-content>
      @for (month of months; track month.name) {
        <h3>{{ month.name }}</h3>
        <div class="grid">
          @for (item of month.items; track item.media.id) {
            <button type="button" [attr.aria-label]="label(item)" (click)="open(item)">
              <img
                #thumb
                alt=""
                [attr.data-id]="item.media.id"
                [src]="urls()[item.media.id] ?? blank"
              />
              @if (item.media.kind === 'video') {
                <mat-icon>play_circle</mat-icon>
              }
            </button>
          }
        </div>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton type="button" mat-dialog-close>Close</button>
    </mat-dialog-actions>
  `,
  styles: `
    mat-dialog-content {
      width: 640px;
      max-width: 100%;
      box-sizing: border-box;
    }

    h3 {
      margin: 12px 0 8px;
      font-weight: 500;
    }

    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
      gap: 8px;
    }

    button:not([matButton]) {
      position: relative;
      aspect-ratio: 1;
      padding: 0;
      border: 0;
      border-radius: 6px;
      overflow: hidden;
      background: var(--mat-sys-surface-variant);
      cursor: pointer;

      &:focus-visible {
        outline: 3px solid var(--mat-sys-primary);
      }

      mat-icon {
        position: absolute;
        right: 6px;
        bottom: 6px;
        color: #fff;
        filter: drop-shadow(0 0 3px #000);
      }
    }

    img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlbumDialog {
  private readonly store = inject(DiaryStore);
  private readonly dialogs = inject(MatDialog);
  private readonly dialog = inject<MatDialogRef<AlbumDialog, Shown>>(MatDialogRef);
  private readonly items = inject<Shown[]>(MAT_DIALOG_DATA);
  private readonly thumbs = viewChildren<ElementRef<HTMLImageElement>>('thumb');

  protected readonly blank = 'data:,';
  protected readonly urls = signal<Record<string, string>>({});
  protected readonly months: { name: string; items: Shown[] }[] = [];

  constructor() {
    for (const item of this.items) {
      const name = headingFor(item.date).split(' ').slice(2).join(' ');
      const last = this.months.at(-1);
      if (last?.name === name) last.items.push(item);
      else this.months.push({ name, items: [item] });
    }
    let over = false;
    // Pictures are only decrypted once they scroll into view.
    const watcher = new IntersectionObserver((seen) => {
      for (const { isIntersecting, target } of seen) {
        if (!isIntersecting) continue;
        watcher.unobserve(target);
        const { media } = this.items.find(
          (one) => one.media.id === (target as HTMLElement).dataset['id'],
        )!;
        void this.store
          .readMedia(media.id, 'p')
          .catch(() => null)
          .then((bytes) => {
            if (!bytes || over) return;
            const url = URL.createObjectURL(new Blob([bytes], { type: media.previewType }));
            this.urls.update((urls) => ({ ...urls, [media.id]: url }));
          });
      }
    });
    effect(() => this.thumbs().forEach(({ nativeElement }) => watcher.observe(nativeElement)));
    inject(DestroyRef).onDestroy(() => {
      over = true;
      watcher.disconnect();
      Object.values(this.urls()).forEach((url) => URL.revokeObjectURL(url));
    });
  }

  protected label({ media, date }: Shown) {
    return `${media.caption ?? (media.kind === 'video' ? 'Video' : 'Photo')}, ${headingFor(date)}`;
  }

  protected open(item: Shown) {
    const data = { items: this.items, index: this.items.indexOf(item) };
    this.dialogs
      .open(MediaViewer, { ...VIEWER_SIZE, data })
      .afterClosed()
      .subscribe((chosen?: Shown) => chosen && this.dialog.close(chosen));
  }
}
