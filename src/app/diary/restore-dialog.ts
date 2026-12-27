import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { OpenBackup, openBackup } from './backup-file';
import { DiaryStore, LockState, Restored } from './diary-store';

/** Brings back a backup file. Closes with what was restored. */
@Component({
  selector: 'app-restore-dialog',
  imports: [MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule],
  template: `
    <h2 mat-dialog-title>Restore a backup</h2>
    <form (submit)="submit($event)">
      <mat-dialog-content>
        <p>
          @if (adopting) {
            Your diary will open with the passcode this backup was made with.
          } @else {
            Days from the backup are added to this diary. Nothing you have written here is removed.
          }
        </p>
        <input #file type="file" accept=".json,.diary" hidden (change)="choose(file)" />
        <input #folder type="file" webkitdirectory hidden (change)="choose(folder)" />
        <button matButton="outlined" type="button" [disabled]="busy()" (click)="file.click()">
          {{ backup() ? 'Choose another file' : 'Choose file' }}
        </button>
        <button matButton type="button" [disabled]="busy()" (click)="folder.click()">
          Choose backup folder
        </button>
        <p class="hint">
          Automatic backups keep photos and videos beside the backup, so choose their folder. The
          newest backup in it is used.
        </p>
        @if (backup()) {
          <p class="chosen">{{ fileName() }}</p>
          <mat-form-field>
            <mat-label>Passcode of this backup</mat-label>
            <input #passcode matInput type="password" autocomplete="current-password" />
            <mat-hint>The one you used when you made it</mat-hint>
          </mat-form-field>
        }
        <div class="error" role="alert">{{ error() }}</div>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button matButton type="button" mat-dialog-close [disabled]="busy()">Cancel</button>
        <button matButton="filled" type="submit" [disabled]="busy() || !backup()">Restore</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    form {
      width: 340px;
      max-width: 100%;
    }

    p {
      margin: 0 0 12px;
    }

    .hint {
      margin-top: 8px;
      font-size: 0.85em;
    }

    .chosen {
      margin-top: 12px;
      overflow-wrap: anywhere;
    }

    mat-form-field {
      width: 100%;
    }

    .error {
      margin-top: 8px;
      color: var(--mat-sys-error);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RestoreDialog {
  private readonly store = inject(DiaryStore);
  private readonly dialog = inject<MatDialogRef<RestoreDialog, Restored>>(MatDialogRef);
  private readonly passcode = viewChild<ElementRef<HTMLInputElement>>('passcode');

  /** True when there is no working diary here, so the backup brings its own lock. */
  protected readonly adopting = inject<LockState>(MAT_DIALOG_DATA) !== 'set';
  protected readonly backup = signal<OpenBackup | null>(null);
  protected readonly fileName = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected async choose(input: HTMLInputElement) {
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length) return;
    this.error.set('');
    const backup = await openBackup(files).catch(() => null);
    this.backup.set(backup);
    this.fileName.set(backup?.file.name ?? '');
    if (!backup) this.error.set('There is no diary backup there, or it is damaged.');
  }

  protected async submit(event: Event) {
    event.preventDefault();
    const backup = this.backup();
    if (this.busy() || !backup) return;
    this.busy.set(true);
    this.error.set('');
    this.dialog.disableClose = true;
    try {
      const restored = await this.store.restore(
        backup.backup,
        this.passcode()?.nativeElement.value ?? '',
        backup.media,
      );
      if (restored) return this.dialog.close(restored);
      this.error.set('That passcode doesn’t open this backup. Try again.');
    } catch {
      this.error.set('The backup couldn’t be stored here. The browser’s storage may be full.');
    } finally {
      this.busy.set(false);
      this.dialog.disableClose = false;
    }
  }
}
