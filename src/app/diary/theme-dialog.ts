import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  viewChildren,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { renderCover } from './paper';
import { COVER_W } from './texture';
import { DiaryThemes, THEMES } from './themes';

/** Same as in the styles below. */
const WIDTH = 92;

/** A row of small diaries to choose from. The choice shows on the desk behind it at once. */
@Component({
  selector: 'app-theme-dialog',
  imports: [MatButtonModule, MatDialogModule],
  template: `
    <h2 mat-dialog-title>Choose a diary</h2>
    <mat-dialog-content>
      <div class="covers">
        @for (theme of all; track theme.id) {
          <button
            type="button"
            [attr.aria-pressed]="themes.current() === theme"
            (click)="themes.choose(theme)"
          >
            <canvas #cover aria-hidden="true"></canvas>
            <span>{{ theme.name }}</span>
          </button>
        }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton="filled" type="button" mat-dialog-close>Done</button>
    </mat-dialog-actions>
  `,
  styles: `
    .covers {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 12px;
      padding: 4px;
    }

    .covers button {
      width: 108px;
      padding: 8px 4px 6px;
      border: 0;
      border-radius: 8px;
      background: none;
      color: inherit;
      font: var(--mat-sys-label-large);
      cursor: pointer;
    }

    .covers button:hover {
      background: color-mix(in srgb, currentColor 8%, transparent);
    }

    .covers button[aria-pressed='true'] {
      background: color-mix(in srgb, var(--mat-sys-primary) 22%, transparent);
      box-shadow: inset 0 0 0 2px var(--mat-sys-primary);
    }

    .covers button:focus-visible {
      outline: 2px solid currentColor;
      outline-offset: 2px;
    }

    canvas {
      display: block;
      width: 92px;
      height: 129px;
      margin: 0 auto 8px;
      border-radius: 1px 3px 3px 1px;
      box-shadow: 0 3px 7px rgb(0 0 0 / 0.45);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ThemeDialog {
  protected readonly themes = inject(DiaryThemes);
  protected readonly all = THEMES;
  private readonly covers = viewChildren<ElementRef<HTMLCanvasElement>>('cover');

  constructor() {
    afterNextRender(() => {
      const resolution = (WIDTH / COVER_W) * Math.max(2, devicePixelRatio);
      this.covers().forEach(({ nativeElement: target }, i) => {
        // Fine detail is painted larger and scaled down, or it would turn to noise.
        const source = renderCover(THEMES[i], resolution * 2);
        target.width = source.width / 2;
        target.height = source.height / 2;
        const ctx = target.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(source, 0, 0, target.width, target.height);
      });
    });
  }
}
