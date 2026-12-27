import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Media, PRINT_STYLES, printOf } from './media';
import { PAGE_W } from './page-size';

const STYLE_NAMES = {
  tape: 'Taped in',
  polaroid: 'Instant photo',
  corners: 'Photo corners',
  plain: 'Plain',
};

/** Handles and buttons around a chosen photo. Sits at the middle of it, inside the book. */
@Component({
  selector: 'app-media-tools',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule],
  template: `
    <div
      class="outline"
      [style.width.px]="print().width"
      [style.height.px]="print().height"
      [style.transform]="'translate(-50%, -50%) rotate(' + media().angle + 'rad)'"
    >
      <span
        class="knob turn"
        title="Turn"
        [style.scale]="1 / scale()"
        (pointerdown)="grab($event)"
        (pointermove)="turn($event)"
        (pointerup)="release($event)"
        (pointercancel)="release($event)"
      ></span>
      <span
        class="knob size"
        title="Resize"
        [style.scale]="1 / scale()"
        (pointerdown)="grab($event)"
        (pointermove)="resize($event)"
        (pointerup)="release($event)"
        (pointercancel)="release($event)"
      ></span>
    </div>
    <div
      class="bar"
      [class.above]="above()"
      [style.left.px]="barX()"
      [style.top.px]="barY()"
      [style.scale]="1 / scale()"
    >
      @if (writing()) {
        <input
          #text
          type="text"
          maxlength="80"
          aria-label="Caption"
          placeholder="Caption"
          [value]="media().caption ?? ''"
          (keydown.enter)="caption(text.value)"
          (keydown.escape)="writing.set(false)"
        />
        <button matIconButton type="button" aria-label="Save caption" (click)="caption(text.value)">
          <mat-icon>check</mat-icon>
        </button>
      } @else {
        <button
          matIconButton
          type="button"
          [attr.aria-label]="media().kind === 'video' ? 'Play' : 'View large'"
          [matTooltip]="media().kind === 'video' ? 'Play' : 'View large'"
          (click)="view.emit()"
        >
          <mat-icon>{{ media().kind === 'video' ? 'play_arrow' : 'open_in_full' }}</mat-icon>
        </button>
        <button
          matIconButton
          type="button"
          aria-label="Caption"
          matTooltip="Caption"
          (click)="writeCaption()"
        >
          <mat-icon>edit</mat-icon>
        </button>
        <button
          matIconButton
          type="button"
          aria-label="Change frame"
          [matTooltip]="'Frame: ' + styleName()"
          (click)="nextStyle()"
        >
          <mat-icon>filter_frames</mat-icon>
        </button>
        <button
          matIconButton
          type="button"
          aria-label="Bring to front"
          matTooltip="Bring to front"
          (click)="raise.emit()"
        >
          <mat-icon>flip_to_front</mat-icon>
        </button>
        <button
          matIconButton
          type="button"
          aria-label="Take off the page"
          matTooltip="Take off the page"
          (click)="remove.emit()"
        >
          <mat-icon>delete</mat-icon>
        </button>
      }
    </div>
  `,
  styles: `
    :host {
      position: absolute;
      z-index: 5;
      width: 0;
      height: 0;
    }

    .outline {
      position: absolute;
      box-sizing: border-box;
      outline: 1.5px dashed var(--mat-sys-primary);
      outline-offset: 3px;
      pointer-events: none;
    }

    .knob {
      position: absolute;
      width: 18px;
      height: 18px;
      border: 2px solid #fff;
      border-radius: 50%;
      background: var(--mat-sys-primary);
      box-shadow: 0 1px 4px rgb(0 0 0 / 0.5);
      pointer-events: auto;
      touch-action: none;

      /* Easier to hit with a finger. */
      &::after {
        position: absolute;
        inset: -12px;
        content: '';
      }
    }

    .turn {
      top: -38px;
      left: calc(50% - 11px);
      cursor: grab;
    }

    .size {
      right: -14px;
      bottom: -14px;
      cursor: nwse-resize;
    }

    .bar {
      position: absolute;
      left: 0;
      display: flex;
      align-items: center;
      padding: 0 4px;
      border-radius: 22px;
      background: var(--mat-sys-surface);
      box-shadow: 0 2px 10px rgb(0 0 0 / 0.45);
      transform: translateX(-50%);
      transform-origin: 0 0;

      &.above {
        transform: translate(-50%, -100%);
      }
    }

    input {
      width: 190px;
      padding: 8px 12px;
      border: 0;
      outline: 0;
      background: none;
      color: var(--mat-sys-on-surface);
      font: inherit;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MediaTools {
  readonly media = input.required<Media>();
  /** How many screen pixels one book unit takes. */
  readonly scale = input.required<number>();
  /** Whether the buttons go above, because the photo is low on the page. */
  readonly above = input(false);
  /** Changes while dragging are not kept yet, the last one is. */
  readonly change = output<{ change: Partial<Media>; keep: boolean }>();
  readonly view = output<void>();
  readonly raise = output<void>();
  readonly remove = output<void>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly writing = signal(false);
  protected readonly print = computed(() => printOf(this.media()));
  protected readonly styleName = computed(() => STYLE_NAMES[this.media().style]);
  protected readonly barY = computed(() => {
    const { width, height } = this.print();
    const { angle } = this.media();
    const reach =
      (Math.abs(Math.sin(angle)) * width + Math.abs(Math.cos(angle)) * height) / 2 +
      (this.above() ? 48 : 20);
    if (!this.above()) return reach;
    return Math.max(-reach, 52 / this.scale() - this.media().y);
  });
  /** Keeps the buttons on the page, which on a phone is all there is to see. */
  protected readonly barX = computed(() => {
    const half = 106 / this.scale();
    const { x } = this.media();
    return Math.max(half, Math.min(PAGE_W - half, x)) - x;
  });

  private grabbed: { width: number; reach: number } | null = null;

  /** From the middle of the photo to the pointer, in screen pixels. */
  private reach(event: PointerEvent): [number, number] {
    const { left, top } = this.host.getBoundingClientRect();
    return [event.clientX - left, event.clientY - top];
  }

  protected grab(event: PointerEvent) {
    event.preventDefault();
    event.stopPropagation();
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    this.grabbed = { width: this.media().width, reach: Math.hypot(...this.reach(event)) || 1 };
  }

  protected resize(event: PointerEvent) {
    if (!this.grabbed) return;
    const { width, reach } = this.grabbed;
    const change = { width: (width * Math.hypot(...this.reach(event))) / reach };
    this.change.emit({ change, keep: false });
  }

  protected turn(event: PointerEvent) {
    if (!this.grabbed) return;
    const [x, y] = this.reach(event);
    let angle = Math.atan2(y, x) + Math.PI / 2;
    if (angle > Math.PI) angle -= Math.PI * 2;
    // Straight is easy to find.
    const quarter = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
    if (Math.abs(angle - quarter) < 0.05) angle = quarter;
    this.change.emit({ change: { angle }, keep: false });
  }

  protected release(event: PointerEvent) {
    event.stopPropagation();
    if (!this.grabbed) return;
    this.grabbed = null;
    this.change.emit({ change: {}, keep: true });
  }

  protected nextStyle() {
    const at = PRINT_STYLES.indexOf(this.media().style);
    const style = PRINT_STYLES[(at + 1) % PRINT_STYLES.length];
    this.change.emit({ change: { style }, keep: true });
  }

  protected writeCaption() {
    this.writing.set(true);
    setTimeout(() => this.host.querySelector('input')?.focus());
  }

  protected caption(text: string) {
    this.writing.set(false);
    const caption = text.replace(/\s+/g, ' ').trim();
    this.change.emit({ change: { caption: caption || undefined }, keep: true });
  }
}
