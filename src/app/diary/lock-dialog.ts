import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { DiaryStore, LockState, MIN_PASSCODE } from './diary-store';

/** Asks for the passcode, or for a first one. Closes with true once the diary is unlocked,
 * or with 'restore' to bring back a backup instead. */
@Component({
  selector: 'app-lock-dialog',
  imports: [MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule],
  templateUrl: './lock-dialog.html',
  styles: `
    form {
      width: 340px;
      max-width: 100%;
    }

    mat-form-field {
      width: 100%;
      margin-top: 8px;
    }

    p {
      margin: 0 0 8px;
    }

    .error {
      color: var(--mat-sys-error);
    }

    mat-dialog-actions {
      flex-wrap: wrap;
    }

    .change {
      margin-right: auto;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LockDialog {
  private readonly store = inject(DiaryStore);
  private readonly dialog = inject<MatDialogRef<LockDialog, boolean | 'restore'>>(MatDialogRef);

  private readonly currentField = viewChild<ElementRef<HTMLInputElement>>('current');
  private readonly nextField = viewChild<ElementRef<HTMLInputElement>>('next');
  private readonly repeatField = viewChild<ElementRef<HTMLInputElement>>('repeat');

  protected readonly minimum = MIN_PASSCODE;
  protected readonly state = signal(inject<LockState>(MAT_DIALOG_DATA));
  protected readonly changing = signal(false);
  protected readonly choosing = computed(() => this.state() === 'new' || this.changing());
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly title = computed(() => {
    if (this.state() === 'broken' || this.state() === 'unsupported') return 'Can’t open the diary';
    if (this.changing()) return 'Change passcode';
    return this.state() === 'new' ? 'Choose a passcode' : 'Unlock your diary';
  });

  protected toggleChanging() {
    this.changing.update((changing) => !changing);
    this.error.set('');
  }

  protected async submit(event: Event) {
    event.preventDefault();
    const current = this.currentField()?.nativeElement.value ?? '';
    const next = this.nextField()?.nativeElement.value ?? '';
    const repeat = this.repeatField()?.nativeElement.value ?? '';
    if (this.busy()) return;
    if (this.choosing()) {
      if (next.length < MIN_PASSCODE) {
        return this.error.set(`Use at least ${MIN_PASSCODE} characters.`);
      }
      if (next !== repeat) return this.error.set('The two passcodes don’t match.');
    }
    this.error.set('');
    this.busy.set(true);
    this.dialog.disableClose = true;
    try {
      if (this.state() === 'new') {
        if (await this.store.create(next)) return this.dialog.close(true);
        this.state.set(await this.store.lockState());
        this.error.set('A passcode was already set in another tab. Enter that one.');
      } else {
        const opened = this.changing()
          ? await this.store.changePasscode(current, next)
          : await this.store.unlock(current);
        if (opened) return this.dialog.close(true);
        this.error.set(
          this.changing() ? 'The current passcode is wrong.' : 'That passcode is wrong. Try again.',
        );
      }
    } catch {
      this.error.set('This browser could not store the passcode. Its storage may be full.');
    } finally {
      this.busy.set(false);
      this.dialog.disableClose = false;
    }
  }
}
