import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatRadioModule } from '@angular/material/radio';
import type { Way } from './discard';

export interface DiscardChoices {
  /** What can be let go of, the likeliest first. */
  labels: string[];
  /** Whether there are automatic backups that may hold copies. */
  backups: boolean;
}

export interface DiscardAnswer {
  choice: number;
  way: Way;
  purge: boolean;
}

const WAYS: { way: Way; name: string; icon: string }[] = [
  { way: 'burn', name: 'Burn it', icon: 'local_fire_department' },
  { way: 'tear', name: 'Tear it up', icon: 'content_cut' },
  { way: 'crumple', name: 'Crumple it', icon: 'delete' },
  { way: 'shred', name: 'Shred it', icon: 'reorder' },
];

/** Asks what to let go of, and how. Closes with the answer, or nothing when it stays. */
@Component({
  selector: 'app-discard-dialog',
  imports: [MatButtonModule, MatCheckboxModule, MatDialogModule, MatIconModule, MatRadioModule],
  template: `
    <h2 mat-dialog-title>Let go of a page</h2>
    <mat-dialog-content>
      @if (data.labels.length > 1) {
        <mat-radio-group
          aria-label="What to let go of"
          [value]="choice()"
          (change)="choice.set($event.value)"
        >
          @for (label of data.labels; track $index) {
            <mat-radio-button [value]="$index">{{ label }}</mat-radio-button>
          }
        </mat-radio-group>
      } @else {
        <p>{{ data.labels[0] }}</p>
      }
      @if (data.backups) {
        <mat-checkbox [checked]="purge()" (change)="purge.set($event.checked)">
          Remove it from automatic backups too
        </mat-checkbox>
      }
      <p class="final">
        <strong>It will be gone for good.</strong> Undo can’t bring it back. Backups you downloaded
        or copied elsewhere are not changed.
      </p>
      <div class="ways" role="group" aria-label="How to let go of it">
        @for (option of ways; track option.way) {
          <button type="button" matButton="tonal" (click)="answer(option.way)">
            <mat-icon>{{ option.icon }}</mat-icon>
            {{ option.name }}
          </button>
        }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton type="button" mat-dialog-close cdkFocusInitial>Keep it</button>
    </mat-dialog-actions>
  `,
  styles: `
    mat-dialog-content {
      width: 400px;
      max-width: 100%;
      box-sizing: border-box;
    }

    mat-radio-group {
      display: grid;
    }

    p {
      margin: 0 0 4px;
    }

    .final {
      margin: 12px 0 16px;
    }

    .ways {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiscardDialog {
  protected readonly data = inject<DiscardChoices>(MAT_DIALOG_DATA);
  private readonly dialog = inject<MatDialogRef<DiscardDialog, DiscardAnswer>>(MatDialogRef);
  protected readonly ways = WAYS;
  protected readonly choice = signal(0);
  protected readonly purge = signal(true);

  protected answer(way: Way) {
    this.dialog.close({ choice: this.choice(), way, purge: this.data.backups && this.purge() });
  }
}
