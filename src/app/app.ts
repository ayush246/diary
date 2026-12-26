import { Component } from '@angular/core';
import { DiaryBook } from './diary/diary-book';

@Component({
  imports: [DiaryBook],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {}
