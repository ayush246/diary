import { ChangeDetectionStrategy, Component, inject, ViewEncapsulation } from '@angular/core';
import { provideNativeDateAdapter } from '@angular/material/core';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { dateKey } from './diary-store';

/** Calendar for finding a day. Days that have been written on are marked. */
@Component({
  selector: 'app-day-picker',
  imports: [MatDatepickerModule, MatDialogModule],
  providers: [provideNativeDateAdapter()],
  template: `
    <h2 mat-dialog-title>Find a day</h2>
    <mat-dialog-content>
      <mat-calendar
        [selected]="selected"
        [startAt]="selected"
        [maxDate]="today"
        [dateClass]="mark"
        (selectedChange)="pick($event)"
      />
    </mat-dialog-content>
  `,
  styles: `
    app-day-picker mat-calendar {
      width: 296px;
      max-width: 100%;
    }

    app-day-picker .written .mat-calendar-body-cell-content::after {
      content: '';
      position: absolute;
      bottom: 4px;
      left: calc(50% - 2.5px);
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: currentColor;
    }
  `,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DayPicker {
  private readonly data = inject<{ written: string[]; selected: string }>(MAT_DIALOG_DATA);
  private readonly dialog = inject<MatDialogRef<DayPicker, string>>(MatDialogRef);
  private readonly written = new Set(this.data.written);
  protected readonly today = new Date();
  protected readonly selected = new Date(`${this.data.selected}T00:00`);
  protected readonly mark = (date: Date) => (this.written.has(dateKey(date)) ? 'written' : '');

  protected pick(date: Date | null) {
    if (date) this.dialog.close(dateKey(date));
  }
}
