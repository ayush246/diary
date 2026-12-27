import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { DiaryStore } from './diary-store';
import { headingFor } from './layout';
import type { Media } from './media';

export interface Shown {
  media: Media;
  date: string;
}

const ENDINGS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
};

/** Shows photos and videos large. Closes with the one whose page the owner wants to see. */
@Component({
  selector: 'app-media-viewer',
  imports: [MatButtonModule, MatDialogModule, MatIconModule, MatTooltipModule],
  template: `
    <div class="stage" (click)="$event.target === $event.currentTarget && dialog.close()">
      @if (missing()) {
        <p>This file is missing or damaged. Restoring a backup may bring it back.</p>
      } @else if (url()) {
        @if (now().media.kind === 'video') {
          <video
            [src]="url()"
            controls
            autoplay
            playsinline
            [attr.aria-label]="label()"
            (timeupdate)="watching($event)"
          ></video>
        } @else {
          <img [src]="url()" [alt]="label()" />
        }
      }
    </div>
    <div class="foot">
      <p>
        @if (now().media.caption; as caption) {
          <strong>{{ caption }}</strong>
        }
        {{ heading() }}
      </p>
      <button
        matIconButton
        type="button"
        aria-label="Go to this page"
        matTooltip="Go to this page"
        (click)="dialog.close(now())"
      >
        <mat-icon>menu_book</mat-icon>
      </button>
      <a
        matIconButton
        aria-label="Save a copy"
        matTooltip="Save a copy. It will not be encrypted."
        [class.off]="!url()"
        [href]="url()"
        [download]="fileName()"
      >
        <mat-icon>download</mat-icon>
      </a>
      <button matIconButton type="button" aria-label="Close" matTooltip="Close" mat-dialog-close>
        <mat-icon>close</mat-icon>
      </button>
    </div>
    @if (data.items.length > 1) {
      <button
        matIconButton
        type="button"
        class="step back"
        aria-label="Previous"
        [disabled]="!index()"
        (click)="step(-1)"
      >
        <mat-icon>chevron_left</mat-icon>
      </button>
      <button
        matIconButton
        type="button"
        class="step on"
        aria-label="Next"
        [disabled]="index() === data.items.length - 1"
        (click)="step(1)"
      >
        <mat-icon>chevron_right</mat-icon>
      </button>
    }
  `,
  styles: `
    :host {
      display: grid;
      grid-template-rows: 1fr auto;
      width: 100%;
      height: 100%;
      background: #14110f;
      color: #f2ece0;
      --mat-icon-button-icon-color: #f2ece0;
      --mat-icon-button-disabled-icon-color: #f2ece055;
    }

    .stage {
      display: grid;
      place-items: center;
      min-height: 0;
      padding: 16px;
    }

    img,
    video {
      max-width: 100%;
      max-height: 100%;
      min-height: 0;
      object-fit: contain;
    }

    .foot {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 4px 16px 10px;

      p {
        flex: 1;
        min-width: 0;
        margin: 0;
        overflow-wrap: anywhere;
      }

      strong {
        display: block;
      }
    }

    .off {
      visibility: hidden;
    }

    .step {
      position: absolute;
      top: calc(50% - 40px);
      background: rgb(20 17 15 / 0.55);
    }

    .back {
      left: 10px;
    }

    .on {
      right: 10px;
    }
  `,
  host: {
    '(document:keydown.arrowleft)': 'step(-1)',
    '(document:keydown.arrowright)': 'step(1)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MediaViewer {
  private readonly store = inject(DiaryStore);
  protected readonly data = inject<{ items: Shown[]; index: number }>(MAT_DIALOG_DATA);
  protected readonly dialog = inject<MatDialogRef<MediaViewer, Shown>>(MatDialogRef);

  protected readonly index = signal(this.data.index);
  protected readonly now = computed(() => this.data.items[this.index()]);
  protected readonly heading = computed(() => headingFor(this.now().date));
  protected readonly url = signal('');
  protected readonly missing = signal(false);
  protected readonly label = computed(() => {
    const { kind, caption } = this.now().media;
    return caption ?? `${kind === 'video' ? 'Video' : 'Photo'} of ${this.heading()}`;
  });
  protected readonly fileName = computed(() => {
    const { type, id } = this.now().media;
    return `diary-${this.now().date}-${id.slice(0, 4)}.${ENDINGS[type] ?? type.split('/')[1]}`;
  });

  constructor() {
    effect((onCleanup) => {
      const { media } = this.now();
      let url = '';
      let over = false;
      this.url.set('');
      this.missing.set(false);
      void this.store
        .readMedia(media.id, 'f')
        .catch(() => null)
        .then((bytes) => {
          if (over) return;
          if (!bytes) return this.missing.set(true);
          url = URL.createObjectURL(new Blob([bytes], { type: media.type }));
          this.url.set(url);
        });
      onCleanup(() => {
        over = true;
        if (url) URL.revokeObjectURL(url);
      });
    });
    inject(DestroyRef).onDestroy(() => this.url.set(''));
  }

  protected step(by: number) {
    this.index.update((at) => Math.max(0, Math.min(this.data.items.length - 1, at + by)));
  }

  /** Someone watching a video is still there, so the diary must not lock itself. */
  protected watching(event: Event) {
    event.target!.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

/** How the viewer fills the window. */
export const VIEWER_SIZE = {
  width: '100vw',
  height: '100dvh',
  maxWidth: '100vw',
  maxHeight: '100dvh',
  panelClass: 'whole-window',
  restoreFocus: false,
  autoFocus: 'dialog',
};
