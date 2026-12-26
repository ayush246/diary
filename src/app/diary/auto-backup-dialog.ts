import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { AutoBackup } from './auto-backup';

/** Turns automatic backups on and off, and shows how they are doing. */
@Component({
  selector: 'app-auto-backup-dialog',
  imports: [DatePipe, MatButtonModule, MatDialogModule],
  template: `
    <h2 mat-dialog-title>Automatic backup</h2>
    <mat-dialog-content>
      @if (!backup.supported) {
        <p>
          This browser can’t save to a folder by itself. Edge and Chrome on a computer can. Here,
          use “Download a backup” instead.
        </p>
      } @else if (backup.state() === 'off') {
        <p>
          Choose a folder, and the diary keeps an encrypted copy there while you write and whenever
          you close it.
        </p>
        <p>Pick a folder that syncs to another device, and your diary survives losing this one.</p>
      } @else {
        <p>
          Folder: <strong>{{ backup.folder() }}</strong>
        </p>
        @if (backup.last(); as last) {
          <p>Up to date as of {{ last | date: 'd MMMM, HH:mm' }}.</p>
        }
        @if (backup.state() === 'paused') {
          <p class="error" role="alert">
            Paused, because the browser needs your permission to use the folder again.
          </p>
        } @else if (backup.state() === 'failed') {
          <p class="error" role="alert">
            The last backup could not be written. The folder may have been moved or deleted, or the
            disk may be full.
          </p>
        }
        <p>
          To bring entries back, use “Restore a backup” and choose a file from this folder. Older
          files are cleared out, except for the last 14 and one for every month.
        </p>
      }
      <div class="error" role="alert">{{ error() }}</div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (backup.supported && backup.state() !== 'off') {
        <button matButton type="button" class="first" [disabled]="busy()" (click)="run('turnOff')">
          Turn off
        </button>
        <button matButton type="button" [disabled]="busy()" (click)="run('choose')">
          Change folder
        </button>
      }
      @if (backup.state() === 'paused' || backup.state() === 'failed') {
        <button matButton="filled" type="button" [disabled]="busy()" (click)="run('resume')">
          {{ backup.state() === 'paused' ? 'Allow' : 'Try again' }}
        </button>
      } @else if (backup.supported && backup.state() === 'off') {
        <button matButton type="button" mat-dialog-close>Cancel</button>
        <button matButton="filled" type="button" [disabled]="busy()" (click)="run('choose')">
          Choose folder
        </button>
      } @else {
        <button matButton="filled" type="button" mat-dialog-close>Done</button>
      }
    </mat-dialog-actions>
  `,
  styles: `
    mat-dialog-content {
      width: 400px;
      max-width: 100%;
      box-sizing: border-box;
    }

    p {
      margin: 0 0 12px;
      overflow-wrap: anywhere;
    }

    .error {
      color: var(--mat-sys-error);
    }

    mat-dialog-actions {
      flex-wrap: wrap;
    }

    .first {
      margin-right: auto;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AutoBackupDialog {
  protected readonly backup = inject(AutoBackup);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected async run(action: 'choose' | 'resume' | 'turnOff') {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.backup[action]();
    } catch {
      this.error.set('That didn’t work. Try again, or choose another folder.');
    } finally {
      this.busy.set(false);
    }
  }
}
