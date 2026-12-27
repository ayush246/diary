import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { boundsOf as reachOf, covers, findRoom, fitted, Media } from './media';
import { MediaShelf } from './media-shelf';
import { MediaTools } from './media-tools';
import type { Shown } from './media-viewer';
import { AutoBackup } from './auto-backup';
import type { DiscardAnswer, DiscardChoices } from './discard-dialog';
import { Companion, CompanionError, PREFERRED_MODEL, Trouble } from './companion';
import { REPLY_MARK } from './hand';
import { OVERHANG } from './texture';
import { DiaryThemes } from './themes';
import { DiarySound } from './diary-sound';
import { dateKey, DiaryStore, Restored } from './diary-store';
import {
  boundsOf,
  drawPartial,
  easeThrough,
  measureFallback,
  pointAt,
  Trace,
  traceOf,
} from './ink';
import {
  caretAt,
  CaretMove,
  Content,
  EntryLayout,
  Glyph,
  headingFor,
  LINE_H,
  layOut,
  moveCaret,
  offsetAt,
  PAGE_H,
  PAGE_W,
  revise,
  withoutPage,
} from './layout';
import type { PictureKind } from './illustrate';
import { dabsOf, drawDabs, NIBS, Sketch, StrokeBuilder, touches } from './sketch';
import { drawTurn, Leaf, TURN_MARGIN } from './page-turn';
import { Face, PagePainter, Side } from './paper';

/** Pen speed in book units per second when it is not catching up with the typing. */
const PEN_SPEED = 270;
const AIR_SPEED = 900;
const PAGE_SECONDS = 0.95;
const COVER_SECONDS = 1.25;
const CLASP_SECONDS = 0.35;
/** An open diary locks itself after this long without being touched. */
const IDLE_MINUTES = 5;

interface PenPoint {
  x: number;
  y: number;
}

/** A stroke being drawn, or a rub with the eraser. */
interface Drawing {
  pointer: number;
  date: string;
  page: number;
  side: Side;
  box: DOMRect;
  /** Missing while erasing. */
  stroke?: StrokeBuilder;
  before: Sketch[];
  x: number;
  y: number;
  width: number;
  time: number;
}

interface Change {
  date: string;
  page: number;
  before: Sketch[];
  after: Sketch[];
}

const hasContent = (entry: Content) =>
  !!entry.text || entry.sketches.length > 0 || entry.media.length > 0;

/** A photo being moved over the pages. */
interface Move {
  pointer: number;
  id: string;
  date: string;
  /** From the pointer to the middle of the photo. */
  dx: number;
  dy: number;
  from: PenPoint;
  moved: boolean;
}

const TROUBLE: Record<Trouble, string> = {
  offline: 'The diary can’t write back, because Ollama isn’t running. Start it and ask again.',
  empty: `The diary needs a local model to write back. Get one with: ollama pull ${PREFERRED_MODEL}`,
  blind: `The diary needs a local model that can see pictures. Get one with: ollama pull ${PREFERRED_MODEL}`,
  failed: 'The diary couldn’t find the words. Try asking again.',
};
/** The diary writes back unhurriedly, however much it has to say. */
const REPLY_HURRY = 3;

const ERASER_RADIUS = 9;

/** A picture the diary is drawing. It is saved already, but only shown as far as the pen got. */
interface Plot {
  page: number;
  side: Side;
  queue: Sketch[];
  undrawn: Set<Sketch>;
  /** Index of the last point of the first stroke in the queue that is on the paper. */
  point: number;
  down: boolean;
  speed: number;
  /** Set when the page was painted afresh, without the stroke in progress. */
  lost: boolean;
}

const PICTURE_SECONDS = 16;

interface Writing {
  glyph: Glyph;
  trace: Trace;
  stroke: number;
  distance: number;
  /** Whether the nib is on the paper. */
  down: boolean;
  /** The page as it was before this letter. */
  under?: { image: HTMLCanvasElement; x: number; y: number };
}

@Component({
  selector: 'app-diary-book',
  imports: [MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, MediaTools],
  templateUrl: './diary-book.html',
  styleUrl: './diary-book.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.--board]': 'themes.current().board',
    '[style.--paper]': 'themes.current().paper.base',
    '[style.--ink]': 'themes.current().inks[0].colour',
    '(window:resize)': 'fit()',
    '(window:pagehide)': 'store.flush()',
    '(window:beforeunload)': 'leaving($event)',
    '(document:pointerdown)': 'touched()',
    '(document:input)': 'touched()',
    '(document:visibilitychange)': 'visibilityChanged()',
    '(document:keydown)': 'documentKey($event)',
    '(document:dragover)': 'filesOver($event)',
    '(document:dragleave)': 'dropping.set(false)',
    '(document:drop)': 'filesDropped($event)',
    '(document:paste)': 'filesPasted($event)',
  },
})
export class DiaryBook {
  protected readonly store = inject(DiaryStore);
  protected readonly companion = inject(Companion);
  protected readonly autoBackup = inject(AutoBackup);
  protected readonly sound = inject(DiarySound);
  protected readonly themes = inject(DiaryThemes);
  private readonly shelf = inject(MediaShelf);
  private readonly dialog = inject(MatDialog);
  private readonly injector = inject(Injector);

  protected readonly pageW = PAGE_W;
  protected readonly pageH = PAGE_H;
  protected readonly turnMargin = TURN_MARGIN;
  protected readonly lineH = LINE_H;

  private readonly leftCanvas = viewChild<ElementRef<HTMLCanvasElement>>('left');
  private readonly rightCanvas = viewChild<ElementRef<HTMLCanvasElement>>('right');
  private readonly coverCanvas = viewChild<ElementRef<HTMLCanvasElement>>('cover');
  private readonly turnCanvas = viewChild<ElementRef<HTMLCanvasElement>>('turn');
  private readonly paper = viewChild<ElementRef<HTMLTextAreaElement>>('paper');
  private readonly pen = viewChild<ElementRef<SVGElement>>('pen');

  /** The book is drawn in the browser only. */
  protected readonly ready = signal(false);
  protected readonly settled = signal(false);
  protected readonly today = signal('');
  private readonly entries = signal<EntryLayout[]>([]);
  protected readonly activeDate = signal('');
  protected readonly selection = signal<[number, number]>([0, 0]);
  protected readonly focused = signal(false);

  /** 0 is the closed book. Spread n shows faces 2n - 1 and 2n. */
  protected readonly spread = signal(0);
  protected readonly turning = signal(false);
  /** Set while the cover is moving, so the book can slide into place alongside it. */
  protected readonly closed = signal(true);
  /** Set while the cover is in the air, and so on neither side of the book. */
  protected readonly coverTurning = signal(false);
  protected readonly overhang = OVERHANG;
  protected readonly scale = signal(1);
  /** On narrow windows only one page fits, and this is the one in view. */
  protected readonly single = signal(false);
  protected readonly side = signal<Side>('right');
  private readonly visibleHeight = signal(0);
  protected readonly writing = signal(false);

  private readonly starts = computed(() => {
    const starts = new Map<string, number>();
    let face = 2;
    for (const entry of this.entries()) {
      starts.set(entry.date, face);
      face += entry.pages;
    }
    return starts;
  });

  private readonly faces = computed<Face[]>(() => {
    const faces: Face[] = [{ kind: 'cover' }, { kind: 'endpaper' }];
    for (const { date, pages } of this.entries()) {
      for (let page = 0; page < pages; page++) faces.push({ kind: 'page', date, page });
    }
    // There is always another empty page to turn to.
    faces.push({ kind: 'blank' });
    if (faces.length % 2 === 0) faces.push({ kind: 'blank' });
    return faces;
  });

  protected readonly lastSpread = computed(() => (this.faces().length - 1) / 2);
  private readonly active = computed(() =>
    this.entries().find((entry) => entry.date === this.activeDate()),
  );
  protected readonly activeHeading = computed(() =>
    this.activeDate() ? headingFor(this.activeDate()) : '',
  );

  private readonly caret = computed(() => {
    const entry = this.active();
    return entry ? this.place(entry, caretAt(entry, this.selection()[1])) : null;
  });
  protected readonly caretInView = computed(() => {
    const caret = this.caret();
    return caret && !this.turning() && caret.spread === this.spread() ? caret : null;
  });

  protected readonly highlights = computed(() => {
    const entry = this.active();
    const [from, to] = this.selection();
    if (!entry || from === to || this.turning()) return [];
    return entry.rows.flatMap((row) => {
      const inside = row.stops.filter((stop) => stop.offset >= from && stop.offset <= to);
      if (!inside.length || inside[0].offset === to) return [];
      const start = this.place(entry, { page: row.page, x: inside[0].x, y: row.y });
      if (start.spread !== this.spread()) return [];
      return [
        { x: start.x, y: row.y, width: Math.max(5, inside[inside.length - 1].x - inside[0].x) },
      ];
    });
  });

  protected readonly bookTransform = computed(() => {
    const shift = this.closed()
      ? -PAGE_W / 2
      : this.single()
        ? this.side() === 'right'
          ? -PAGE_W / 2
          : PAGE_W / 2
        : 0;
    const scale = this.scale();
    let lift = 0;
    // Keep the line being written above an on-screen keyboard.
    const caret = this.caretInView();
    const hidden = globalThis.innerHeight - this.visibleHeight();
    if (caret && this.focused() && hidden > 120) {
      const middle = globalThis.innerHeight / 2;
      lift = Math.min(0, this.visibleHeight() * 0.6 - (middle + (caret.y - PAGE_H / 2) * scale));
    }
    return `translate(-50%, -50%) translate(${shift * scale}px, ${lift}px) scale(${scale})`;
  });

  protected readonly atStart = computed(() => this.closed() && !this.turning());
  protected readonly atEnd = computed(
    () => this.spread() >= this.lastSpread() && (!this.single() || this.side() === 'right'),
  );

  private readonly painter = new PagePainter();
  private pending = new Set<number>();
  private current: Writing | null = null;
  private penAt: PenPoint = { x: PAGE_W * 1.5, y: PAGE_H * 0.7 };
  private penLift = 1;
  private frame = 0;
  private lastTime = 0;
  /** Whether the book should turn to wherever the pen is. Off while leafing through. */
  private follow = false;
  private goalX: number | null = null;
  private dragging = false;
  private turnTarget: number | null = null;
  private opening = false;
  private sealing = false;
  private lastTouch = Date.now();
  /** Changing this replaces the text field, and with it the browser's undo history. */
  protected readonly session = signal(0);
  protected readonly inks = computed(() => this.themes.current().inks);
  protected readonly nibs = NIBS;
  protected readonly drawing = signal(false);
  protected readonly ink = signal(0);
  protected readonly nib = signal(0);
  protected readonly erasing = signal(false);
  /** Whether the pen is held over the paper while drawing. */
  protected readonly hovering = signal(false);
  protected readonly undoable = signal<Change[]>([]);
  protected readonly redoable = signal<Change[]>([]);
  private drawn: Drawing | null = null;
  private plot: Plot | null = null;
  /** Ends the show of a page being destroyed. */
  private lettingGo?: AbortController;
  /** The last drawing of each day that the diary has replied to. */
  private readonly seen = new Map<string, string>();
  /** The photo that has handles around it. */
  protected readonly chosen = signal('');
  private move: Move | null = null;
  private moveFrame = 0;
  /** Set while files are held over the diary. */
  protected readonly dropping = signal(false);
  protected readonly noticeAction = signal<{ label: string; run: () => void } | null>(null);
  protected readonly chosenPlace = computed(() => {
    if (!this.chosen() || this.turning() || this.drawing()) return null;
    for (const entry of this.entries()) {
      const media = entry.media.find(({ id }) => id === this.chosen());
      if (!media) continue;
      const place = this.place(entry, media);
      if (place.spread !== this.spread()) return null;
      const { y, height } = reachOf(media);
      return { ...place, media, date: entry.date, above: y + height > PAGE_H - 110 };
    }
    return null;
  });
  protected readonly plotting = signal(false);
  private drawnUnder?: HTMLCanvasElement;
  private drawFrame = 0;
  private quiet?: ReturnType<typeof setTimeout>;
  private stylus = false;

  protected readonly autoBackupStopped = computed(() =>
    ['paused', 'failed'].includes(this.autoBackup.state()),
  );
  protected readonly notice = signal('');
  private noticeTimer?: ReturnType<typeof setTimeout>;
  private resolution = 1;

  constructor() {
    afterNextRender(() => {
      this.start();
      const viewport = window.visualViewport;
      const measure = () => this.visibleHeight.set(viewport?.height ?? innerHeight);
      measure();
      viewport?.addEventListener('resize', measure);
      const idle = setInterval(() => this.lockWhenIdle(), 10_000);
      this.destroy.onDestroy(() => {
        clearInterval(idle);
        viewport?.removeEventListener('resize', measure);
        cancelAnimationFrame(this.frame);
        this.sound.scribble(0);
        this.store.flush();
      });
    });
  }
  private readonly destroy = inject(DestroyRef);

  /** Lets a new look show as soon as it is chosen. */
  private readonly restyle = effect(() => {
    this.themes.current();
    untracked(() => this.fit());
  });

  /** Tells when automatic backups stop while the diary is in use. */
  private readonly watchAutoBackup = effect(() => {
    this.autoBackupStopped();
    untracked(() => this.reportAutoBackup());
  });

  /** Paints photos once they have been decrypted, and has those of the next pages ready. */
  private readonly developed = effect(() => {
    this.shelf.arrived();
    untracked(() => {
      if (this.ready() && !this.turning() && !this.drawn) this.paintSpread();
    });
  });
  private readonly prepare = effect(() => {
    const spread = this.spread();
    const starts = this.starts();
    if (!spread || this.store.locked()) return;
    for (const entry of this.entries()) {
      for (const media of entry.media) {
        const at = Math.ceil((starts.get(entry.date)! + media.page) / 2);
        if (Math.abs(at - spread) <= 1) untracked(() => this.shelf.preview(media));
      }
    }
  });

  private start() {
    this.painter.pictureOf = (media) => this.shelf.preview(media);
    const today = dateKey(new Date());
    this.today.set(today);
    this.entries.set([layOut(today, '', measureFallback)]);
    this.ready.set(true);
    afterNextRender(
      () => {
        this.fit();
        // Moves are animated only once the book has been put in its place.
        requestAnimationFrame(() => requestAnimationFrame(() => this.settled.set(true)));
      },
      { injector: this.injector },
    );
  }

  // ---- Fitting and painting ----

  protected fit() {
    if (!this.ready()) return;
    const { innerWidth: width, innerHeight: height } = window;
    const single = width < height * 1.05;
    this.single.set(single);
    this.scale.set(
      Math.min((width - (single ? 20 : 90)) / (PAGE_W * (single ? 1 : 2)), (height - 108) / PAGE_H),
    );
    this.resolution = Math.min(3, this.scale() * Math.max(1, devicePixelRatio));
    this.painter.prepare(this.themes.current(), this.resolution);
    const front = this.painter.cover();
    const cover = this.coverCanvas()!.nativeElement;
    cover.width = front.width;
    cover.height = front.height;
    cover.getContext('2d')!.drawImage(front, 0, 0);
    for (const ref of [this.leftCanvas(), this.rightCanvas()]) {
      ref!.nativeElement.width = Math.round(PAGE_W * this.resolution);
      ref!.nativeElement.height = Math.round(PAGE_H * this.resolution);
    }
    const turn = this.turnCanvas()!.nativeElement;
    turn.width = Math.round((PAGE_W + TURN_MARGIN) * 2 * this.resolution);
    turn.height = Math.round((PAGE_H + TURN_MARGIN * 2) * this.resolution);
    if (!this.turning()) this.paintSpread();
    this.placePen();
  }

  private context(side: Side) {
    return (side === 'left' ? this.leftCanvas() : this.rightCanvas())!.nativeElement.getContext(
      '2d',
    )!;
  }

  private inkFor(face: Face | undefined): [EntryLayout?, Set<number>?, Set<Sketch>?] {
    if (face?.kind !== 'page') return [];
    const entry = this.entries().find(({ date }) => date === face.date);
    return [entry, face.date === this.activeDate() ? this.pending : undefined, this.plot?.undrawn];
  }

  private paintSpread(left = this.spread() * 2 - 1, right = this.spread() * 2) {
    const faces = this.faces();
    this.painter.paint(this.context('left'), faces[left], 'left', ...this.inkFor(faces[left]));
    this.painter.paint(this.context('right'), faces[right], 'right', ...this.inkFor(faces[right]));
    if (this.current) this.current.under = undefined;
    if (this.plot) this.plot.lost = true;
    this.drawCurrent();
  }

  /** Draws the letter the pen is busy with, as far as it has got. */
  private drawCurrent() {
    const now = this.current;
    const ctx = now && this.pageContext(now.glyph);
    if (!now || !ctx) return;
    // Each frame starts again from the page underneath, so that a letter looks the same while
    // it is being written as it does afterwards.
    if (now.under) {
      const { image, x, y } = now.under;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(x, y, image.width, image.height);
      ctx.drawImage(image, x, y);
      ctx.restore();
    } else {
      const [left, top, right, bottom] = boundsOf(now.glyph, now.trace);
      const x = Math.max(0, Math.floor(left * this.resolution));
      const y = Math.max(0, Math.floor(top * this.resolution));
      const image = document.createElement('canvas');
      image.width = Math.max(1, Math.ceil(right * this.resolution) - x);
      image.height = Math.max(1, Math.ceil(bottom * this.resolution) - y);
      image.getContext('2d')!.drawImage(ctx.canvas, -x, -y);
      now.under = { image, x, y };
    }
    const colour = this.painter.inkFor(now.glyph.reply);
    drawPartial(ctx, now.glyph, now.trace, now.stroke, now.distance, colour);
  }

  private pageContext(glyph: Glyph) {
    const entry = this.active();
    if (!entry) return null;
    const place = this.place(entry, glyph);
    return place.spread === this.spread() ? this.context(place.side) : null;
  }

  /** Where a spot on an entry's page falls in the book. */
  private place(entry: EntryLayout, spot: { page: number; x: number; y: number }) {
    const face = this.starts().get(entry.date)! + spot.page;
    const side: Side = face % 2 ? 'left' : 'right';
    return {
      spread: Math.ceil(face / 2),
      side,
      x: spot.x + (side === 'right' ? PAGE_W : 0),
      y: spot.y,
    };
  }

  // ---- Turning pages ----

  protected async open() {
    if (this.turning() || this.spread() || !(await this.unlock())) return;
    this.activate(this.today());
    // A fresh day starts with the pen writing the date.
    const entry = this.active()!;
    if (!hasContent(entry)) {
      this.pending = new Set(entry.glyphs.filter(({ key }) => key < 0).map(({ key }) => key));
    }
    this.focusPaper();
    await this.turnTo(1);
    this.follow = true;
    this.run();
  }

  /** Asks for the passcode if needed. Resolves to whether the diary can be opened. */
  private async unlock(): Promise<boolean> {
    if (this.opening || this.sealing) return false;
    this.sound.wake();
    if (!this.store.locked()) return true;
    this.opening = true;
    try {
      const { LockDialog } = await import('./lock-dialog');
      const data = await this.store.lockState();
      const dialog = this.dialog.open(LockDialog, { data, restoreFocus: false });
      const answer = await firstValueFrom(dialog.afterClosed());
      if (answer === 'restore') {
        const restored = await this.askForBackup();
        if (!restored) return false;
        this.reportRestored(restored);
      } else if (!answer) return false;
      await this.loadEntries();
      this.touched();
      void this.resumeAutoBackup();
      void this.companion.warmUp();
      this.sound.clasp();
      await new Promise((resolve) => setTimeout(resolve, CLASP_SECONDS * 1000));
      return true;
    } finally {
      this.opening = false;
    }
  }

  private async loadEntries() {
    const saved = await this.store.load();
    const today = this.today();
    if (!saved.has(today)) saved.set(today, { date: today, text: '' });
    this.entries.set(
      [...saved.values()]
        .sort((a, b) => (a.date < b.date ? -1 : 1))
        .map(({ date, text, sketches, media }) =>
          layOut(date, text, measureFallback, sketches, media),
        ),
    );
    this.undoable.set([]);
    this.redoable.set([]);
  }

  // ---- Backups ----

  protected async backUp() {
    if (!(await this.unlock())) return;
    const backup = await this.store.backup().catch(() => null);
    if (backup) {
      const { packBackup } = await import('./backup-file');
      const url = URL.createObjectURL(await packBackup(backup, this.store.sealedMedia));
      const link = document.createElement('a');
      link.href = url;
      link.download = `diary-backup-${dateKey(new Date())}.${backup.media ? 'diary' : 'json'}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const days = Object.keys(backup.entries).length;
      this.notify(`Backup with ${days} ${days === 1 ? 'day' : 'days'} sent to your downloads.`);
    } else {
      this.notify('The backup could not be made, because the latest changes are not saved.');
    }
    this.lockIfClosed();
  }

  protected async setUpAutoBackup() {
    if (!(await this.unlock())) return;
    const { AutoBackupDialog } = await import('./auto-backup-dialog');
    const dialog = this.dialog.open(AutoBackupDialog, { restoreFocus: false });
    dialog.afterClosed().subscribe(() => this.lockIfClosed());
  }

  private async resumeAutoBackup() {
    await this.autoBackup.resume();
    this.reportAutoBackup();
  }

  private reportAutoBackup() {
    if (!this.autoBackupStopped()) return;
    this.notify('Automatic backup has stopped. Open the menu to see why.');
  }

  protected async restore() {
    if (this.turning() || this.sealing || this.opening) return;
    // Without a diary here there is nothing to unlock: the backup brings its own lock.
    const fresh = this.store.locked() && (await this.store.lockState()) !== 'set';
    if (!fresh && !(await this.unlock())) return;
    this.finishWriting();
    const restored = await this.askForBackup();
    if (!restored) return this.lockIfClosed();
    if (this.store.locked()) return;
    this.reportRestored(restored);
    // The open day may have changed, so it is loaded again along with everything else.
    this.activeDate.set('');
    await this.loadEntries();
    this.touched();
    if (this.spread()) this.goToToday();
    else await this.open();
  }

  private async askForBackup(): Promise<Restored | undefined> {
    const { RestoreDialog } = await import('./restore-dialog');
    const data = await this.store.lockState();
    const dialog = this.dialog.open(RestoreDialog, { data, restoreFocus: false });
    return firstValueFrom(dialog.afterClosed());
  }

  private reportRestored({ days, unreadable, missing }: Restored) {
    if (missing) {
      return this.notify(
        `Restored, but ${missing} ${missing === 1 ? 'photo or video was' : 'photos or videos were'} not in the backup. If it is an automatic backup, restore again and choose its whole folder.`,
        15_000,
      );
    }
    const found = days
      ? `Restored ${days} ${days === 1 ? 'day' : 'days'}.`
      : 'Everything in that backup was already here.';
    this.notify(
      unreadable ? `${found} ${unreadable} in the file were damaged and left out.` : found,
    );
  }

  private notify(
    message: string,
    duration = 7000,
    action: { label: string; run: () => void } | null = null,
  ) {
    this.noticeAction.set(action);
    this.notice.set(message);
    clearTimeout(this.noticeTimer);
    if (duration < Infinity) {
      this.noticeTimer = setTimeout(() => {
        this.notice.set('');
        this.noticeAction.set(null);
      }, duration);
    }
  }

  private lockIfClosed() {
    if (!this.spread() && !this.turning()) void this.seal();
  }

  /** Closes the diary, which locks it. */
  protected lock() {
    this.dialog.closeAll();
    this.stopFollowing();
    if (this.spread() || this.turning()) void this.turnTo(0);
    else void this.seal();
  }

  /** Once the cover is shut: saves what is left, then forgets the key and everything readable. */
  private async seal() {
    if (this.sealing || this.store.locked()) return;
    this.companion.cancel();
    this.lettingGo?.abort();
    this.seen.clear();
    this.chosen.set('');
    this.move = null;
    this.noticeAction.set(null);
    this.sealing = true;
    this.paper()?.nativeElement.blur();
    try {
      // If saving fails the diary stays unlocked, because locking would lose the text.
      await this.autoBackup.beforeLock();
      if (!(await this.store.flush())) return;
      this.store.lock();
      this.pending.clear();
      this.current = null;
      this.writing.set(false);
      this.stopDrawing();
      this.undoable.set([]);
      this.redoable.set([]);
      this.shelf.clear();
      this.drawnUnder = undefined;
      this.activeDate.set('');
      this.selection.set([0, 0]);
      this.entries.set([layOut(this.today(), '', measureFallback)]);
      this.session.update((session) => session + 1);
      this.paintSpread();
      this.sound.clasp();
    } finally {
      this.sealing = false;
    }
  }

  protected touched() {
    // Coming back to a diary that should have locked must not keep it open.
    if (!this.lockWhenIdle()) this.lastTouch = Date.now();
  }

  private lockWhenIdle(): boolean {
    if (this.store.locked() || this.opening) return false;
    if (Date.now() - this.lastTouch < IDLE_MINUTES * 60_000) return false;
    this.lastTouch = Date.now();
    this.lock();
    return true;
  }

  protected leaving(event: BeforeUnloadEvent) {
    if (this.store.unsaved) event.preventDefault();
  }

  protected async next() {
    if (!this.spread()) return this.open();
    this.leaf(1);
  }

  protected previous() {
    this.leaf(-1);
  }

  private leaf(direction: 1 | -1) {
    this.chosen.set('');
    this.stopFollowing();
    if (this.single() && !this.turning()) {
      const ahead: Side = direction === 1 ? 'right' : 'left';
      if (this.side() !== ahead && this.spread()) {
        this.side.set(ahead);
        return;
      }
    }
    const from = this.turnTarget ?? this.spread();
    void this.turnTo(Math.max(0, Math.min(this.lastSpread(), from + direction)));
  }

  /** Leafing away: whatever the pen had left to write is simply there. */
  private stopFollowing() {
    this.sound.wake();
    this.follow = false;
    this.goalX = null;
    this.finishWriting();
  }

  private finishWriting() {
    this.finishPicture();
    if (!this.pending.size && !this.current) return;
    this.pending.clear();
    this.current = null;
    this.writing.set(false);
    this.sound.scribble(0);
    if (!this.turning()) this.paintSpread();
  }

  protected goToToday() {
    this.goToDate(this.today());
  }

  private goToDate(date: string) {
    this.stopFollowing();
    this.stopDrawing();
    this.activate(date);
    this.focusPaper();
    this.follow = true;
    this.run();
  }

  /** Turns to a spread. Asking again during a turn changes where the book ends up. */
  private async turnTo(target: number): Promise<void> {
    const running = this.turning();
    this.turnTarget = target;
    if (running) return;
    this.turning.set(true);
    while (this.turnTarget !== null && this.turnTarget !== this.spread()) {
      // The cover always opens onto the first page before anything else.
      const from = this.spread();
      const to: number = from === 0 ? 1 : this.turnTarget === 0 && from > 1 ? 1 : this.turnTarget;
      await this.turnLeaf(from, to);
      this.spread.set(to);
      this.coverTurning.set(false);
      this.paintSpread();
      // The cover has to be in its new place before the picture of it turning goes away.
      await new Promise<void>((resolve) =>
        afterNextRender(() => resolve(), { injector: this.injector }),
      );
    }
    this.turnTarget = null;
    this.turning.set(false);
    const turn = this.turnCanvas()?.nativeElement;
    turn?.getContext('2d')!.setTransform(1, 0, 0, 1, 0, 0);
    turn?.getContext('2d')!.clearRect(0, 0, turn.width, turn.height);
    if (this.spread()) this.run();
    else await this.seal();
  }

  private turnLeaf(from: number, to: number): Promise<void> {
    const forward = to > from;
    const cover = from === 0 || to === 0;
    // Hidden tabs do not animate, and a diary locking itself there must not wait.
    const still = document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const faces = this.faces();
    const low = Math.min(from, to);
    const high = Math.max(from, to);
    const render = (index: number, side: Side) =>
      this.painter.render(faces[index], side, ...this.inkFor(faces[index]));
    const leaf: Leaf = {
      right: cover ? this.painter.cover() : render(low * 2, 'right'),
      left: cover ? this.painter.insideCover() : render(high * 2 - 1, 'left'),
      forward,
      stiff: cover,
      overhang: cover ? OVERHANG : 0,
    };
    const seconds = cover ? COVER_SECONDS : PAGE_SECONDS;
    if (cover) this.closed.set(to === 0);
    this.side.set(forward && !cover && this.single() ? 'left' : 'right');
    if (still) return Promise.resolve();

    const ctx = this.turnCanvas()!.nativeElement.getContext('2d')!;
    drawTurn(ctx, leaf, 0, this.resolution);
    this.paintSpread(low * 2 - 1, high * 2);
    this.coverTurning.set(cover);
    if (cover) this.sound.turnCover(seconds);
    else this.sound.turnPage(seconds);
    return new Promise((resolve) => {
      let began = 0;
      const step = (time: number) => {
        began ||= time;
        const t = Math.min(1, (time - began) / (seconds * 1000));
        const eased = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
        drawTurn(ctx, leaf, eased, this.resolution);
        if (t < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
  }

  // ---- Typing ----

  private activate(date: string, offset?: number) {
    if (date !== this.activeDate()) {
      this.companion.cancel();
      this.finishWriting();
      const left = this.activeDate();
      // A day opened from the calendar and left empty never happened.
      this.entries.update((entries) => {
        const kept = entries.filter(
          (entry) =>
            hasContent(entry) ||
            entry.date === date ||
            entry.date === this.today() ||
            entry.date !== left,
        );
        if (!kept.some((entry) => entry.date === date)) {
          kept.push(layOut(date, '', measureFallback));
          kept.sort((a, b) => (a.date < b.date ? -1 : 1));
        }
        return kept;
      });
      this.activeDate.set(date);
      this.paper()!.nativeElement.value = this.active()!.text;
    }
    const at = offset ?? this.active()!.text.length;
    this.select(at, at);
  }

  private select(anchor: number, head: number) {
    const paper = this.paper()!.nativeElement;
    paper.setSelectionRange(
      Math.min(anchor, head),
      Math.max(anchor, head),
      head < anchor ? 'backward' : 'forward',
    );
    this.selection.set([Math.min(anchor, head), Math.max(anchor, head)]);
  }

  private focusPaper() {
    this.paper()!.nativeElement.focus({ preventScroll: true });
  }

  protected typed() {
    const paper = this.paper()!.nativeElement;
    const before = this.active();
    if (!before || this.store.locked() || before.text === paper.value) return;
    this.finishPicture();
    this.sound.wake();
    this.follow = true;
    this.goalX = null;
    const after = layOut(before.date, paper.value, measureFallback, before.sketches, before.media);
    this.chosen.set('');
    const revision = revise(before, after, this.pending);
    this.pending = revision.pending;

    const kept = this.current && after.byKey.get(this.current.glyph.key);
    const same =
      kept &&
      this.pending.has(kept.key) &&
      kept.cluster === this.current!.glyph.cluster &&
      kept.x === this.current!.glyph.x &&
      kept.line === this.current!.glyph.line &&
      kept.page === this.current!.glyph.page;
    const interrupted = !!this.current && !same;
    if (interrupted) this.current = null;

    const grew = after.pages !== before.pages;
    this.entries.update((entries) => entries.map((entry) => (entry === before ? after : entry)));
    this.selectionChanged();
    if (this.spread() > this.lastSpread()) this.spread.set(this.lastSpread());
    if ((revision.disturbed || interrupted || grew) && !this.turning()) this.paintSpread();
    this.saveEntry(after);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) this.finishWriting();
    this.run();
  }

  protected selectionChanged() {
    const { selectionStart, selectionEnd } = this.paper()!.nativeElement;
    const [start, end] = this.selection();
    if (start === selectionStart && end === selectionEnd) return;
    this.selection.set([selectionStart, selectionEnd]);
    this.run();
  }

  // ---- Writing back ----

  /** Asks the diary to reply under what has been written, or takes the question back. */
  protected async askDiary(aboutDrawing = false) {
    if (this.companion.thinking()) {
      this.companion.cancel();
      this.notice.set('');
      return;
    }
    if (!this.spread()) await this.open();
    const entry = this.active();
    if (!entry || !this.spread() || this.turnTarget === 0 || this.store.locked()) return;
    const asked = entry.text;
    const { ownDrawings, picturesOf } = await import('./look');
    const drawing = ownDrawings(entry.sketches).at(-1);
    const visible = `${drawing?.path ?? ''} ${entry.media.map(({ id }) => id).join(' ')}`.trim();
    const fresh = !!visible && this.seen.get(entry.date) !== visible;
    if (aboutDrawing && !visible) {
      return this.notify('Draw something or add a photo first, and the diary will take a look.');
    }
    const answered = asked.trimEnd().split('\n').at(-1)!.startsWith(REPLY_MARK);
    if (answered && !fresh && !aboutDrawing) {
      return this.notify('Write something first, and the diary will answer.');
    }
    // Pictures are looked at once, unless the question is about them.
    const images = fresh || aboutDrawing ? picturesOf(entry.sketches) : [];
    if (fresh || aboutDrawing) {
      for (const media of entry.media.slice(-2)) {
        const picture = await this.shelf.forModel(media).catch(() => null);
        if (picture) images.push(picture);
      }
      if (this.store.locked() || this.active() !== entry) return;
    }
    this.stopDrawing();
    this.focusPaper();
    const message = images.length ? 'The diary is looking…' : 'The diary is thinking…';
    const reply = await this.consult(message, () =>
      this.companion.reply(this.entries(), entry.date, images),
    );
    if (!reply) return;
    if (images.length) this.seen.set(entry.date, visible);
    this.insertReply(asked, reply);
  }

  /** Waits for the model, telling how it goes. Resolves to null when nothing should happen. */
  private async consult<T>(message: string, work: () => Promise<T | null>): Promise<T | null> {
    this.notify(message, Infinity);
    const slow = setTimeout(
      () => this.notify('The diary is waking up. The first time can take a minute…', Infinity),
      8000,
    );
    try {
      const result = await work();
      this.notice.set('');
      return this.spread() && this.turnTarget !== 0 ? result : null;
    } catch (error) {
      this.notify(TROUBLE[error instanceof CompanionError ? error.trouble : 'failed']);
      return null;
    } finally {
      clearTimeout(slow);
    }
  }

  private insertReply(asked: string, reply: string) {
    const paper = this.paper()!.nativeElement;
    const { value, selectionStart, selectionEnd } = paper;
    // Anything written in the meantime ends up below the reply.
    const at = value.startsWith(asked) ? asked.length : value.length;
    const before = at && value[at - 1] !== '\n' ? '\n' : '';
    const after = value[at] === '\n' ? '' : '\n';
    const line = before + REPLY_MARK + reply + after;
    const moved = (offset: number) => (offset < at ? offset : offset + line.length);
    this.focusPaper();
    paper.setSelectionRange(at, at);
    // Deprecated, but the only way to change a text field that undo can take back.
    if (!document.execCommand('insertText', false, line)) {
      paper.setRangeText(line, at, at, 'end');
      this.typed();
    }
    this.select(moved(selectionStart), moved(selectionEnd));
  }

  /** Has the diary draw what was written. */
  protected async askForPicture(kind: PictureKind) {
    if (this.companion.thinking()) return;
    if (!this.spread()) await this.open();
    const { date } = this.active() ?? {};
    if (!date || !this.spread() || this.turnTarget === 0 || this.store.locked()) return;
    const { compose, readPlan, request, STRIP_TOP, weekOf } = await import('./illustrate');
    const days = kind === 'week' ? weekOf(this.entries(), date) : [];
    if (kind === 'week' ? !days.length : !this.active()?.text.trim()) {
      return this.notify('Write something first, and the diary will draw it.');
    }
    this.focusPaper();
    const plan = await this.consult('The diary is picking up its pencils…', () =>
      this.companion.ask(request(kind, this.entries(), date), readPlan),
    );
    const entry = this.active();
    if (!plan || entry?.date !== date) return;

    // A few doodles fit under a short entry. Anything else gets a page to itself.
    const last = entry.rows.at(-1)!;
    const under =
      kind === 'sketch' &&
      last.page === entry.pages - 1 &&
      last.y < STRIP_TOP - 25 &&
      ![...entry.sketches, ...entry.media].some(({ page }) => page === last.page);
    const page = under ? last.page : entry.pages;
    const top = under ? STRIP_TOP : kind === 'sketch' ? 90 : 36;
    await this.drawPicture(date, page, compose(kind, plan, page, top, days));
  }

  /** Puts a picture on a page and lets the pen draw it. */
  private async drawPicture(date: string, page: number, picture: Sketch[]) {
    this.stopFollowing();
    const before = this.entries().find((entry) => entry.date === date)!.sketches;
    const after = [...before, ...picture];
    const length = (sketch: Sketch) =>
      dabsOf(sketch).reduce(
        (sum, dab, i, dabs) =>
          i ? sum + Math.hypot(dab.x - dabs[i - 1].x, dab.y - dabs[i - 1].y) : 0,
        0,
      );
    const total = picture.reduce((sum, sketch) => sum + length(sketch), 0);
    const plot: Plot = {
      page,
      side: 'right',
      queue: [...picture],
      undrawn: new Set(picture),
      point: 0,
      down: false,
      speed: Math.max(PEN_SPEED * 1.6, total / PICTURE_SECONDS),
      lost: false,
    };
    this.plot = plot;
    this.plotting.set(true);
    this.setSketches(date, after);
    this.undoable.update((changes) => [...changes.slice(-99), { date, page, before, after }]);
    this.redoable.set([]);
    const place = this.place(this.active()!, { page, x: 0, y: 0 });
    plot.side = place.side;
    if (this.turning() || place.spread !== this.spread()) await this.turnTo(place.spread);
    while (this.turning()) await new Promise((resolve) => setTimeout(resolve, 50));
    if (this.plot !== plot) return;
    if (this.spread() !== place.spread) return this.finishPicture();
    this.side.set(place.side);
    this.paintSpread();
    if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return this.finishPicture();
    }
    let last = 0;
    const step = (time: number) => {
      if (this.plot !== plot) return;
      const seconds = last ? Math.min(0.05, (time - last) / 1000) : 1 / 60;
      last = time;
      if (this.plotOn(plot, seconds)) requestAnimationFrame(step);
      else this.finishPicture();
    };
    requestAnimationFrame(step);
  }

  /** Draws on for a moment. Returns false once the picture is finished. */
  private plotOn(plot: Plot, seconds: number): boolean {
    const shift = plot.side === 'right' ? PAGE_W : 0;
    const ctx = this.context(plot.side);
    let time = seconds;
    let inked = 0;
    while (time > 1e-5 && plot.queue.length) {
      const sketch = plot.queue[0];
      const dabs = dabsOf(sketch);
      if (!plot.down) {
        time = this.travel({ x: dabs[0].x + shift, y: dabs[0].y }, time, plot.speed / PEN_SPEED);
        if (time <= 0) break;
        plot.down = true;
        plot.point = 0;
        this.penLift = 0;
      }
      const from = plot.lost ? 0 : plot.point;
      while (time > 0 && plot.point < dabs.length - 1) {
        const [a, b] = [dabs[plot.point], dabs[++plot.point]];
        const stretch = Math.hypot(b.x - a.x, b.y - a.y);
        time -= stretch / plot.speed;
        inked += stretch;
      }
      const done = plot.point >= dabs.length - 1;
      const { x, y } = dabs[plot.point];
      this.penAt = { x: x + shift, y };
      drawDabs(ctx, dabs.slice(from, plot.point + 1), this.painter.inkColour(sketch.ink));
      plot.lost = false;
      if (done) {
        plot.undrawn.delete(sketch);
        plot.queue.shift();
        plot.down = false;
      }
    }
    this.sound.scribble(inked / seconds);
    this.placePen();
    return plot.queue.length > 0;
  }

  /** Shows whatever is left of the picture at once. */
  private finishPicture() {
    if (!this.plot) return;
    this.plot = null;
    this.plotting.set(false);
    this.sound.scribble(0);
    if (!this.turning()) this.paintSpread();
  }

  protected paperKey(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (!event.repeat && !this.companion.thinking()) void this.askDiary();
      return;
    }
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      if (event.key === 'PageUp') this.previous();
      else void this.next();
      return;
    }
    const moves: Record<string, CaretMove> = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      Home: 'home',
      End: 'end',
    };
    const move = moves[event.key];
    const entry = this.active();
    if (!move || !entry || event.ctrlKey || event.metaKey || event.altKey) {
      this.goalX = null;
      if (event.key.startsWith('Arrow')) this.follow = true;
      return;
    }
    // The hidden field wraps its text differently from the page, so lines are found here.
    event.preventDefault();
    const paper = this.paper()!.nativeElement;
    const backward = paper.selectionDirection === 'backward';
    const head = backward ? paper.selectionStart : paper.selectionEnd;
    const anchor = backward ? paper.selectionEnd : paper.selectionStart;
    if (move === 'up' || move === 'down') this.goalX ??= caretAt(entry, head).x;
    else this.goalX = null;
    const target = moveCaret(entry, head, move, this.goalX ?? undefined);
    this.follow = true;
    this.select(event.shiftKey ? anchor : target, target);
    this.run();
  }

  protected documentKey(event: KeyboardEvent) {
    if (!this.ready() || this.dialog.openDialogs.length) return;
    if (this.drawing()) {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
        event.preventDefault();
        this.stepHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo');
        return;
      }
      if (key === 'escape') {
        void this.toggleDrawing();
        return;
      }
    }
    if (event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement;
    if (target.closest('app-media-tools input')) return;
    if (this.chosen() && !target.closest('textarea') && this.chosenKey(event)) return;
    // A toolbar button keeps the focus after a click, but letters are still meant for the page.
    const letter = event.key.length === 1 && event.key !== ' ' && !!this.spread();
    if (target.closest('textarea') || (target.closest('button') && !letter)) return;
    if (!this.spread()) {
      if (event.key === 'Enter' || event.key === 'ArrowRight') void this.open();
    } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') this.previous();
    else if (event.key === 'ArrowRight' || event.key === 'PageDown') void this.next();
    else if (event.key.length === 1) {
      // Focus moves before the character lands, so it is typed into the diary.
      this.stopDrawing();
      this.focusPaper();
    }
  }

  // ---- Letting go ----

  /** Destroys a page or a whole day, for good. */
  protected async discard() {
    if (!this.spread() || this.turning() || this.store.locked()) {
      return this.notify('Open the diary at the page you want to let go of.');
    }
    this.stopFollowing();
    const caret = this.caretInView();
    const sides = (['left', 'right'] as Side[])
      .filter((side) => !this.single() || side === this.side())
      .sort((a, b) => Number(b === caret?.side) - Number(a === caret?.side));
    const options: { side: Side; date: string; page: number; whole: boolean; label: string }[] = [];
    for (const side of sides) {
      const face = this.faces()[this.spread() * 2 - (side === 'left' ? 1 : 0)];
      if (face?.kind !== 'page') continue;
      const { date, page } = face;
      const entry = this.entries().find((one) => one.date === date)!;
      const day = headingFor(date);
      const used =
        [...entry.sketches, ...entry.media].some((one) => one.page === page) ||
        entry.glyphs.some((glyph) => glyph.key >= 0 && glyph.page === page && glyph.cluster.trim());
      const several = entry.pages > 1;
      if (used) {
        const label = several ? `Page ${page + 1} of ${day}` : day;
        options.push({ side, date, page, whole: !several, label });
      }
      if (several && hasContent(entry) && !options.some((one) => one.whole && one.date === date)) {
        const label = `All ${entry.pages} pages of ${day}`;
        options.push({ side, date, page, whole: true, label });
      }
    }
    if (!options.length) return this.notify('There is nothing on this page to let go of.');

    const { DiscardDialog } = await import('./discard-dialog');
    const data: DiscardChoices = {
      labels: options.map(({ label }) => label),
      backups: this.autoBackup.state() !== 'off',
    };
    const dialog = this.dialog.open(DiscardDialog, { data, restoreFocus: false });
    const answer: DiscardAnswer | undefined = await firstValueFrom(dialog.afterClosed());
    if (!answer || this.store.locked() || !this.spread() || this.turning()) return;
    const { side, date, page, whole } = options[answer.choice];
    const entry = this.entries().find((one) => one.date === date);
    if (!entry) return;
    const { letGo } = await import('./discard');
    this.companion.cancel();
    this.finishWriting();

    const faces = this.faces();
    const start = this.starts().get(date)!;
    const pages = whole ? Array.from({ length: entry.pages }, (_, i) => i) : [page];
    const image = this.stackOf(
      pages
        .sort((a, b) => Number(a === page) - Number(b === page))
        .slice(-4)
        .map((one) =>
          this.painter.render(faces[start + one], side, ...this.inkFor(faces[start + one])),
        ),
    );
    const canvas = (side === 'left' ? this.leftCanvas() : this.rightCanvas())!.nativeElement;
    const { x, y, width, height } = canvas.getBoundingClientRect();
    const left = whole ? { text: '', sketches: [], media: [] } : withoutPage(entry, page);
    await this.remove(entry, left);
    const files = entry.media.map(({ id }) => id);
    const lost = files.filter((id) => !left.media.some((one) => one.id === id));

    const show = (this.lettingGo = new AbortController());
    const [gone] = await Promise.all([
      this.forget(date, lost, answer.purge),
      letGo(answer.way, { image, x, y, width, height }, this.sound, show.signal),
    ]);
    if (this.store.locked()) return;
    this.notify(
      gone
        ? 'It’s gone.'
        : 'It’s gone from the diary, but could not be removed from every automatic backup.',
    );
  }

  /** Pages lying on top of each other, the last one uppermost. */
  private stackOf(pages: HTMLCanvasElement[]): HTMLCanvasElement {
    if (pages.length === 1) return pages[0];
    const stack = document.createElement('canvas');
    stack.width = pages[0].width;
    stack.height = pages[0].height;
    const ctx = stack.getContext('2d')!;
    pages.forEach((page, i) => {
      const below = pages.length - 1 - i;
      ctx.setTransform(1, 0, 0, 1, stack.width / 2, stack.height / 2);
      ctx.rotate(below * 0.012 * (below % 2 ? 1 : -1));
      ctx.scale(0.985, 0.985);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
      ctx.shadowBlur = 8;
      ctx.drawImage(page, -stack.width / 2, -stack.height / 2);
    });
    return stack;
  }

  /** Takes content out of the book, along with every way of undoing that. */
  private async remove(entry: EntryLayout, left: Content) {
    const { date } = entry;
    const after = layOut(date, left.text, measureFallback, left.sketches, left.media);
    this.chosen.set('');
    this.noticeAction.set(null);
    const kept = (changes: Change[]) => changes.filter((change) => change.date !== date);
    this.undoable.update(kept);
    this.redoable.update(kept);
    this.seen.delete(date);
    this.drawnUnder = undefined;
    this.saveEntry(after);
    const stays = hasContent(after) || date === this.today();
    this.entries.update((entries) =>
      stays
        ? entries.map((one) => (one === entry ? after : one))
        : entries.filter((one) => one !== entry),
    );
    this.activeDate.set('');
    this.selection.set([0, 0]);
    this.session.update((session) => session + 1);
    if (this.spread() > this.lastSpread()) this.spread.set(this.lastSpread());
    // The new text field has to exist before it can be given a day.
    await new Promise<void>((resolve) =>
      afterNextRender(() => resolve(), { injector: this.injector }),
    );
    if (this.store.locked()) return;
    if (!this.activeDate()) this.activate(stays ? date : this.today());
    if (!this.turning()) this.paintSpread();
  }

  /** Resolves to whether nothing of what was removed is left, as far as was asked. */
  private async forget(date: string, files: string[], purge: boolean): Promise<boolean> {
    if (!(await this.store.flush())) return false;
    await this.store.dropMedia(files);
    if (!purge) return true;
    return this.autoBackup.purge(date, files).catch(() => false);
  }

  // ---- Pointer ----

  private spotUnder(event: MouseEvent) {
    return this.spotIn((event.currentTarget as HTMLElement).getBoundingClientRect(), event);
  }

  private spotIn(box: DOMRect, event: MouseEvent) {
    const x = ((event.clientX - box.left) / box.width) * PAGE_W * 2;
    const y = ((event.clientY - box.top) / box.height) * PAGE_H;
    const right = x >= PAGE_W;
    const face = this.faces()[this.spread() * 2 - (right ? 0 : 1)];
    return { face, x: right ? x - PAGE_W : x, y };
  }

  protected pagePressed(event: PointerEvent) {
    if (this.drawing()) return this.drawPressed(event);
    if (event.button || this.turning() || !this.spread()) return;
    event.preventDefault();
    this.sound.wake();
    const { face, x, y } = this.spotUnder(event);
    const media = this.mediaAt(face, x, y);
    if (media && face?.kind === 'page') return this.grabMedia(event, media, face.date);
    this.chosen.set('');
    if (face?.kind === 'blank') this.activate(this.entries().at(-1)!.date);
    else if (face?.kind !== 'page') return;
    else {
      const entry = this.entries().find(({ date }) => date === face.date)!;
      const starts = this.faces().indexOf(face);
      this.activate(face.date, offsetAt(entry, face.page, x, y));
      // Leaving an empty day can move this page to another spread.
      this.dragging =
        this.faces().findIndex(
          (other) => other.kind === 'page' && other.date === face.date && other.page === face.page,
        ) === starts;
    }
    if (this.dragging) (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    if (this.spread() > this.lastSpread()) this.spread.set(this.lastSpread());
    this.paintSpread();
    this.goalX = null;
    this.follow = true;
    this.focusPaper();
    this.run();
  }

  protected pageDragged(event: PointerEvent) {
    if (this.drawing()) return this.drawMoved(event);
    if (this.move) return this.dragMedia(event);
    if (!this.dragging) return;
    const { face, x, y } = this.spotUnder(event);
    const entry = this.active();
    if (face?.kind !== 'page' || !entry || face.date !== entry.date) return;
    const paper = this.paper()!.nativeElement;
    const anchor =
      paper.selectionDirection === 'backward' ? paper.selectionEnd : paper.selectionStart;
    this.select(anchor, offsetAt(entry, face.page, x, y));
  }

  protected pageReleased(event: PointerEvent) {
    if (this.drawn?.pointer === event.pointerId) this.finishDrawing();
    if (this.move?.pointer === event.pointerId) this.dropMedia();
    this.dragging = false;
  }

  // ---- Photos and videos ----

  private mediaAt(face: Face | undefined, x: number, y: number): Media | undefined {
    if (face?.kind !== 'page') return undefined;
    const entry = this.entries().find(({ date }) => date === face.date);
    return entry?.media.filter((media) => media.page === face.page && covers(media, x, y)).at(-1);
  }

  private grabMedia(event: PointerEvent, media: Media, date: string) {
    this.finishWriting();
    this.follow = false;
    if (date !== this.activeDate()) this.activate(date);
    // Without the caret, keys such as Delete are about the photo.
    this.paper()!.nativeElement.blur();
    const again = this.chosen() === media.id;
    this.chosen.set(media.id);
    // A finger has to choose a photo first, so that swiping past one doesn't move it.
    if (event.pointerType === 'touch' && !again) return;
    const { x, y } = this.spotUnder(event);
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.move = {
      pointer: event.pointerId,
      id: media.id,
      date,
      dx: media.x - x,
      dy: media.y - y,
      from: { x: event.clientX, y: event.clientY },
      moved: false,
    };
  }

  private dragMedia(event: PointerEvent) {
    const move = this.move!;
    if (event.pointerId !== move.pointer) return;
    const far = Math.hypot(event.clientX - move.from.x, event.clientY - move.from.y);
    if (!move.moved && far < 4) return;
    move.moved = true;
    const { face, x, y } = this.spotUnder(event);
    let page: number | undefined;
    if (face?.kind === 'page' && face.date === move.date) page = face.page;
    // The empty page after the last day can be used as well.
    else if (face?.kind === 'blank' && this.entries().at(-1)!.date === move.date) {
      page = this.faces().indexOf(face) - this.starts().get(move.date)!;
    }
    if (page === undefined) return;
    cancelAnimationFrame(this.moveFrame);
    this.moveFrame = requestAnimationFrame(() =>
      this.changeMedia(move.date, move.id, { page, x: x + move.dx, y: y + move.dy }, false),
    );
  }

  private dropMedia() {
    const { date, id, moved } = this.move!;
    this.move = null;
    if (!moved) return;
    cancelAnimationFrame(this.moveFrame);
    this.sound.tap();
    this.changeMedia(date, id, {}, true);
  }

  private setMedia(date: string, change: (media: Media[]) => Media[], keep = true) {
    const before = this.entries().find((entry) => entry.date === date);
    if (!before) return;
    const media = change(before.media);
    const after = layOut(date, before.text, measureFallback, before.sketches, media);
    this.finishWriting();
    this.entries.update((entries) => entries.map((entry) => (entry === before ? after : entry)));
    if (keep) this.saveEntry(after);
    this.repaint();
  }

  protected changeMedia(date: string, id: string, change: Partial<Media>, keep: boolean) {
    this.setMedia(
      date,
      (all) => all.map((media) => (media.id === id ? fitted({ ...media, ...change }) : media)),
      keep,
    );
  }

  protected raiseMedia(date: string, id: string) {
    this.setMedia(date, (all) => [
      ...all.filter((media) => media.id !== id),
      ...all.filter((media) => media.id === id),
    ]);
  }

  /** The files stay for a while, so this can be undone. They are cleared out later. */
  protected takeOff(date: string, id: string) {
    const entry = this.entries().find((one) => one.date === date);
    const at = entry?.media.findIndex((media) => media.id === id) ?? -1;
    if (!entry || at < 0) return;
    const media = entry.media[at];
    this.chosen.set('');
    this.setMedia(date, (all) => all.filter((one) => one.id !== id));
    const run = () => {
      this.notice.set('');
      this.noticeAction.set(null);
      this.setMedia(date, (all) => [...all.slice(0, at), media, ...all.slice(at)]);
      this.chosen.set(id);
    };
    const what = media.kind === 'video' ? 'Video' : 'Photo';
    this.notify(`${what} taken off the page.`, 10_000, { label: 'Undo', run });
  }

  /** Returns whether a key was meant for the chosen photo. */
  private chosenKey(event: KeyboardEvent): boolean {
    const place = this.chosenPlace();
    if (!place || event.ctrlKey || event.metaKey || event.altKey) return false;
    const { media, date } = place;
    const onButton = !!(event.target as HTMLElement).closest('button');
    const steps: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const step = steps[event.key];
    if (step) {
      const far = event.shiftKey ? 20 : 4;
      const change = { x: media.x + step[0] * far, y: media.y + step[1] * far };
      this.changeMedia(date, media.id, change, true);
    } else if (event.key === 'Delete' || event.key === 'Backspace') this.takeOff(date, media.id);
    else if (event.key === 'Escape') this.chosen.set('');
    else if (event.key === 'Enter' && !onButton) void this.view(media.id);
    else return false;
    event.preventDefault();
    return true;
  }

  protected viewUnder(event: MouseEvent) {
    if (this.drawing() || this.turning()) return;
    const { face, x, y } = this.spotUnder(event);
    const media = this.mediaAt(face, x, y);
    if (media) void this.view(media.id);
  }

  private allMedia(): Shown[] {
    return this.entries().flatMap(({ date, media }) =>
      [...media].sort((a, b) => a.page - b.page || a.y - b.y).map((one) => ({ media: one, date })),
    );
  }

  /** Shows a photo or video large. */
  protected async view(id: string) {
    const { MediaViewer, VIEWER_SIZE } = await import('./media-viewer');
    if (this.store.locked()) return;
    const items = this.allMedia();
    const data = { items, index: items.findIndex(({ media }) => media.id === id) };
    if (data.index < 0) return;
    const viewer = this.dialog.open(MediaViewer, { ...VIEWER_SIZE, data });
    const shown: Shown | undefined = await firstValueFrom(viewer.afterClosed());
    if (shown) await this.turnToMedia(shown);
  }

  protected async openAlbum() {
    if (!(await this.unlock())) return;
    const items = this.allMedia().reverse();
    if (!items.length) {
      this.notify('There are no photos or videos in the diary yet.');
      return this.lockIfClosed();
    }
    const { AlbumDialog } = await import('./album-dialog');
    const album = this.dialog.open(AlbumDialog, { data: items, restoreFocus: false });
    const shown: Shown | undefined = await firstValueFrom(album.afterClosed());
    if (shown) await this.turnToMedia(shown);
    else this.lockIfClosed();
  }

  private async turnToMedia({ media, date }: Shown) {
    if (this.store.locked()) return;
    this.stopFollowing();
    this.stopDrawing();
    this.activate(date);
    const entry = this.active()!;
    const place = this.place(entry, media);
    if (place.spread !== this.spread()) await this.turnTo(place.spread);
    while (this.turning()) await new Promise((resolve) => setTimeout(resolve, 50));
    if (this.store.locked()) return;
    this.side.set(place.side);
    this.paper()?.nativeElement.blur();
    this.chosen.set(media.id);
  }

  protected chooseFiles(input: HTMLInputElement) {
    if (this.store.locked() || !this.spread()) {
      this.notify('Open the diary first, then add photos and videos.');
      return;
    }
    input.click();
  }

  protected filesChosen(input: HTMLInputElement) {
    const files = [...(input.files ?? [])];
    input.value = '';
    void this.addFiles(files);
  }

  protected filesOver(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('Files')) return;
    // Otherwise the browser would leave the diary and show the file.
    event.preventDefault();
    this.dropping.set(!!this.spread() && !this.store.locked() && !this.dialog.openDialogs.length);
  }

  protected filesDropped(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.dropping.set(false);
    if (this.dialog.openDialogs.length) return;
    const pages = document.querySelector('.pages');
    const box = pages?.getBoundingClientRect();
    const inside =
      box &&
      event.clientX >= box.left &&
      event.clientX <= box.right &&
      event.clientY >= box.top &&
      event.clientY <= box.bottom;
    void this.addFiles([...event.dataTransfer.files], inside ? this.spotIn(box, event) : undefined);
  }

  protected filesPasted(event: ClipboardEvent) {
    const data = event.clipboardData;
    // Text copied from a document often comes with a picture of itself.
    if (!data?.files.length || data.types.includes('text/plain')) return;
    if (this.dialog.openDialogs.length || (event.target as HTMLElement).closest?.('input')) return;
    event.preventDefault();
    void this.addFiles([...data.files]);
  }

  private adding = false;

  /** Puts files on the page: where they were dropped, or where there is room near the caret. */
  private async addFiles(files: File[], spot?: { face?: Face; x: number; y: number }) {
    if (!files.length || this.adding) return;
    if (this.store.locked() || !this.spread() || this.turning()) {
      return this.notify('Open the diary first, then add photos and videos.');
    }
    this.stopDrawing();
    this.finishWriting();
    if (spot?.face?.kind === 'page') this.activate(spot.face.date);
    const date = this.activeDate();
    if (!date) return;
    this.adding = true;
    this.notify('Adding…', Infinity);
    const problems: string[] = [];
    let last = '';
    try {
      const { importFile, ImportError } = await import('./media-import');
      for (const file of files) {
        try {
          const { media, files: parts } = await importFile(file);
          await this.store.addMedia(media.id, parts);
          const entry = this.entries().find((one) => one.date === date);
          if (!entry || this.store.locked()) return;
          this.placeMedia(entry, media, last ? undefined : spot);
          last = media.id;
          this.touched();
        } catch (error) {
          // Locked in the meantime, which is no fault of the file.
          if (this.store.locked()) return;
          problems.push(
            error instanceof ImportError
              ? error.message
              : `“${file.name}” could not be stored. The browser may be out of space.`,
          );
        }
      }
    } finally {
      this.adding = false;
      this.notice.set('');
    }
    if (last) {
      const shown = this.allMedia().find(({ media }) => media.id === last);
      if (shown) await this.turnToMedia(shown);
      this.sound.tap();
    }
    if (problems.length) this.notify(problems.slice(0, 3).join(' '), 12_000);
  }

  private placeMedia(
    entry: EntryLayout,
    added: Pick<Media, 'id' | 'kind' | 'type' | 'previewType' | 'aspect' | 'seconds'>,
    spot?: { face?: Face; x: number; y: number },
  ) {
    const dropped = spot?.face?.kind === 'page' && spot.face.date === entry.date;
    const caret = caretAt(entry, this.selection()[1]);
    const media: Media = {
      ...added,
      page: dropped && spot.face?.kind === 'page' ? spot.face.page : caret.page,
      x: spot?.x ?? PAGE_W / 2,
      y: spot?.y ?? PAGE_H / 2,
      width: Math.max(150, Math.min(260, 215 * Math.sqrt(added.aspect))),
      angle: (Math.random() - 0.5) * 0.09,
      style: 'tape',
    };
    const taken = (page: number) => [
      ...entry.media.filter((one) => one.page === page).map(reachOf),
      ...entry.rows
        .filter((row) => row.page === page && row.stops.length > 1)
        .map(({ y, stops }) => ({
          x: stops[0].x,
          y: y - 24,
          width: stops[stops.length - 1].x - stops[0].x + 8,
          height: LINE_H + 4,
        })),
    ];
    const placed = dropped ? fitted(media) : findRoom(media, taken);
    this.setMedia(entry.date, (all) => [...all, placed]);
  }

  // ---- Drawing ----

  protected async toggleDrawing() {
    if (this.drawing()) {
      this.stopDrawing();
      this.focusPaper();
      return;
    }
    if (!this.spread()) await this.open();
    if (!this.spread() || this.turning()) return;
    this.companion.cancel();
    this.stopFollowing();
    this.paper()!.nativeElement.blur();
    this.chosen.set('');
    this.drawing.set(true);
  }

  private stopDrawing() {
    if (this.drawn) this.finishDrawing();
    this.drawing.set(false);
    this.hovering.set(false);
    this.erasing.set(false);
    this.penLift = 1;
  }

  protected pickInk(ink: number) {
    this.ink.set(ink);
    this.erasing.set(false);
  }

  protected pickNib(nib: number) {
    this.nib.set(nib);
    this.erasing.set(false);
  }

  private saveEntry({ date, text, sketches, media }: EntryLayout) {
    this.store.save({
      date,
      text,
      ...(sketches.length ? { sketches } : {}),
      ...(media.length ? { media } : {}),
    });
  }

  private setSketches(date: string, sketches: Sketch[]) {
    const before = this.entries().find((entry) => entry.date === date);
    if (!before) return;
    const after = layOut(date, before.text, measureFallback, sketches, before.media);
    this.entries.update((entries) => entries.map((entry) => (entry === before ? after : entry)));
    this.saveEntry(after);
  }

  private repaint() {
    if (this.turning()) return;
    if (this.spread() > this.lastSpread()) this.spread.set(this.lastSpread());
    this.paintSpread();
  }

  private drawPressed(event: PointerEvent) {
    if (event.button || this.drawn || this.turning() || !this.spread()) return;
    // With a stylus in use, touches are the resting palm.
    if (event.pointerType === 'pen') this.stylus = true;
    else if (event.pointerType === 'touch' && this.stylus) return;
    event.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
    this.sound.wake();

    const { face, x, y } = this.spotUnder(event);
    if (face?.kind !== 'page' && face?.kind !== 'blank') return;
    const entry =
      face.kind === 'page'
        ? this.entries().find(({ date }) => date === face.date)!
        : this.entries().at(-1)!;
    const target = event.currentTarget as HTMLElement;
    const box = target.getBoundingClientRect();
    const side: Side = (event.clientX - box.left) * 2 >= box.width ? 'right' : 'left';
    // An empty page after the last entry becomes part of that entry.
    const page = this.spread() * 2 - (side === 'right' ? 0 : 1) - this.starts().get(entry.date)!;
    const width = this.widthFor(event, 0);
    this.drawn = {
      pointer: event.pointerId,
      date: entry.date,
      page,
      side,
      box,
      stroke: this.erasing() ? undefined : new StrokeBuilder({ x, y, width }),
      before: entry.sketches,
      x,
      y,
      width,
      time: event.timeStamp,
    };
    target.setPointerCapture(event.pointerId);
    if (this.drawn.stroke) {
      const source = this.context(side).canvas;
      const under = (this.drawnUnder ??= document.createElement('canvas'));
      under.width = source.width;
      under.height = source.height;
      under.getContext('2d')!.drawImage(source, 0, 0);
      this.sound.tap();
      this.showStroke();
    } else this.erase(x, y);
    this.holdPen(event, 0);
  }

  private widthFor(event: PointerEvent, speed: number) {
    const { width } = NIBS[this.nib()];
    if (event.pointerType === 'pen' && event.pressure) return width * (0.45 + event.pressure);
    // Without pressure, a quick line comes out thinner, as it does with real ink.
    return width * (1.12 - Math.min(0.45, speed / 3500));
  }

  private drawMoved(event: PointerEvent) {
    const now = this.drawn;
    if (!now) {
      if (event.pointerType !== 'touch') this.holdPen(event, 1);
      return;
    }
    if (event.pointerId !== now.pointer) return;
    const moves = event.getCoalescedEvents?.() ?? [];
    let travelled = 0;
    const began = now.time;
    for (const move of moves.length ? moves : [event]) {
      const x =
        ((move.clientX - now.box.left) / now.box.width) * PAGE_W * 2 -
        (now.side === 'right' ? PAGE_W : 0);
      const y = ((move.clientY - now.box.top) / now.box.height) * PAGE_H;
      const distance = Math.hypot(x - now.x, y - now.y);
      const seconds = Math.max(0.001, (move.timeStamp - now.time) / 1000);
      travelled += distance;
      if (now.stroke) {
        now.width += (this.widthFor(move, distance / seconds) - now.width) * 0.25;
        now.stroke.add({ x, y, width: now.width });
      } else this.erase(x, y);
      now.x = x;
      now.y = y;
      now.time = move.timeStamp;
    }
    const speed = travelled / Math.max(0.004, (now.time - began) / 1000);
    this.sound.scribble(now.stroke ? speed : speed * 0.3);
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.sound.scribble(0), 45);
    this.holdPen(event, 0);
    if (now.stroke) this.drawFrame ||= requestAnimationFrame(() => this.showStroke());
  }

  /** Draws the unfinished stroke on top of the page as it was before. */
  private showStroke() {
    this.drawFrame = 0;
    const now = this.drawn;
    if (!now?.stroke || !this.drawnUnder || this.turning()) return;
    const ctx = this.context(now.side);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.drawnUnder, 0, 0);
    ctx.scale(this.resolution, this.resolution);
    drawDabs(ctx, now.stroke.dabs, this.painter.inkColour(this.ink()));
  }

  private erase(x: number, y: number) {
    const now = this.drawn!;
    const entry = this.entries().find(({ date }) => date === now.date);
    if (!entry) return;
    const left = entry.sketches.filter(
      (sketch) => sketch.page !== now.page || !touches(sketch, now, { x, y }, ERASER_RADIUS),
    );
    if (left.length === entry.sketches.length) return;
    // Pages are only given up once the eraser is lifted, so nothing shifts underneath it.
    const after: EntryLayout = { ...entry, sketches: left };
    this.entries.update((entries) => entries.map((other) => (other === entry ? after : other)));
    this.repaint();
  }

  private finishDrawing() {
    const now = this.drawn;
    if (!now) return;
    this.drawn = null;
    cancelAnimationFrame(this.drawFrame);
    this.drawFrame = 0;
    clearTimeout(this.quiet);
    this.sound.scribble(0);
    this.penLift = 1;
    this.placePen();
    const entry = this.entries().find(({ date }) => date === now.date);
    if (!entry) return;
    const after = now.stroke
      ? [...entry.sketches, now.stroke.finish(now.page, this.ink())]
      : entry.sketches;
    if (after === now.before) return;
    this.undoable.update((changes) => [
      ...changes.slice(-99),
      { date: now.date, page: now.page, before: now.before, after },
    ]);
    this.redoable.set([]);
    this.setSketches(now.date, after);
    this.repaint();
  }

  protected stepHistory(direction: 'undo' | 'redo') {
    if (this.drawn || this.turning()) return;
    const [from, to] =
      direction === 'undo' ? [this.undoable, this.redoable] : [this.redoable, this.undoable];
    const change = from().at(-1);
    if (!change) return;
    from.update((changes) => changes.slice(0, -1));
    to.update((changes) => [...changes, change]);
    this.setSketches(change.date, direction === 'undo' ? change.before : change.after);
    this.repaint();
    // Show the page the change is on.
    const face = this.starts().get(change.date)! + change.page;
    if (this.single()) this.side.set(face % 2 ? 'left' : 'right');
    const spread = Math.min(this.lastSpread(), Math.ceil(face / 2));
    if (spread !== this.spread()) void this.turnTo(spread);
  }

  /** Keeps the pen, or the eraser, under the pointer. */
  private holdPen(event: PointerEvent, lift: number) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.penAt = {
      x: ((event.clientX - box.left) / box.width) * PAGE_W * 2,
      y: ((event.clientY - box.top) / box.height) * PAGE_H,
    };
    this.penLift = lift;
    this.hovering.set(true);
    this.placePen();
  }

  protected pointerLeft() {
    if (!this.drawn) this.hovering.set(false);
  }

  // ---- The pen ----

  private run() {
    if (this.frame || !this.ready() || this.drawing() || this.plot) return;
    this.lastTime = 0;
    this.frame = requestAnimationFrame((time) => this.tick(time));
  }

  private tick(time: number) {
    this.frame = 0;
    if (this.plot) return;
    const seconds = this.lastTime ? Math.min(0.05, (time - this.lastTime) / 1000) : 1 / 60;
    this.lastTime = time;
    const busy = !this.turning() && this.advance(seconds);
    this.placePen();
    if (busy) this.frame = requestAnimationFrame((next) => this.tick(next));
    else this.sound.scribble(0);
  }

  /** Moves the pen on by a moment. Returns false once it has come to rest. */
  private advance(seconds: number): boolean {
    const entry = this.active();
    if (!entry || !this.spread()) return false;
    // A writer with more to put down writes faster.
    let own = 0;
    for (const key of this.pending) if (!entry.byKey.get(key)?.reply) own++;
    const hurry = Math.min(
      16,
      Math.max(own < this.pending.size ? REPLY_HURRY : 1, 1 + Math.max(0, own - 2) * 0.13),
    );
    let time = seconds;
    let inked = 0;

    while (time > 1e-5) {
      this.current ??= this.pickNext(entry);
      const now = this.current;
      if (!now) break;
      const place = this.place(entry, now.glyph);
      if (place.spread !== this.spread()) {
        this.sound.scribble(0);
        void this.turnTo(place.spread);
        return false;
      }
      this.side.set(place.side);
      const shiftX = place.side === 'right' ? PAGE_W : 0;

      if (!now.glyph.shape) {
        time = this.writeFallback(now, time, hurry, shiftX);
        inked += PEN_SPEED * seconds;
        continue;
      }
      const stroke = now.trace.strokes[now.stroke];
      if (!now.down) {
        const [x, y] = pointAt(stroke, 0);
        time = this.travel({ x: x + shiftX, y }, time, hurry);
        if (time <= 0) break;
        now.down = true;
        now.distance = 0;
        this.penLift = 0;
        if (Math.random() < 0.7 / hurry) this.sound.tap();
      }
      // Small steps, so the pen slows into corners the way a hand does.
      const speed = PEN_SPEED * hurry * (0.45 + 0.75 * easeThrough(stroke, now.distance));
      const stretch = Math.min(
        speed * time,
        2.5 * Math.max(1, hurry / 3),
        stroke.length - now.distance,
      );
      now.distance += stretch;
      inked += stretch;
      time -= stretch / speed;
      const [x, y] = pointAt(stroke, now.distance);
      this.penAt = { x: x + shiftX, y };
      if (now.distance >= stroke.length - 1e-3) {
        now.down = false;
        now.distance = 0;
        if (++now.stroke >= now.trace.strokes.length) {
          this.drawCurrent();
          this.pending.delete(now.glyph.key);
          this.current = null;
        }
      }
    }
    this.drawCurrent();
    this.sound.scribble(inked / seconds);

    const writing = !!this.current || this.pending.size > 0;
    if (writing !== this.writing()) this.writing.set(writing);
    if (writing) return true;

    // Nothing left to write: hover over the place where the next letter goes.
    const caret = this.caret();
    if (!caret) return false;
    if (caret.spread !== this.spread()) {
      if (this.follow) void this.turnTo(caret.spread);
      return false;
    }
    if (this.follow) this.side.set(caret.side);
    return this.travel({ x: caret.x + 3, y: caret.y - 2 }, seconds, 1) <= 0 || this.penLift < 1;
  }

  /** Moves the raised pen towards a point and returns the time left over on arrival. */
  private travel(to: PenPoint, time: number, hurry: number): number {
    const dx = to.x - this.penAt.x;
    const dy = to.y - this.penAt.y;
    const distance = Math.hypot(dx, dy);
    const speed = AIR_SPEED * hurry + distance * 5;
    const reach = speed * time;
    this.penLift = Math.min(1, this.penLift + time * 9);
    if (reach >= distance) {
      this.penAt = to;
      return time - distance / speed;
    }
    this.penAt = {
      x: this.penAt.x + (dx / distance) * reach,
      y: this.penAt.y + (dy / distance) * reach,
    };
    return 0;
  }

  private writeFallback(now: Writing, time: number, hurry: number, shiftX: number): number {
    const { glyph } = now;
    const duration = Math.max(0.08, (glyph.width * 3) / (PEN_SPEED * hurry));
    const from = now.distance;
    const to = Math.min(1, from + time / duration);
    now.distance = to;
    this.penLift = 0;
    this.penAt = {
      x: glyph.x + glyph.width * to + shiftX,
      y: glyph.y - 6 + Math.sin(to * 20) * 6,
    };
    if (to >= 1) {
      this.drawCurrent();
      this.pending.delete(glyph.key);
      this.current = null;
    }
    return time - (to - from) * duration;
  }

  private pickNext(entry: EntryLayout): Writing | null {
    while (this.pending.size) {
      let key = Infinity;
      for (const candidate of this.pending) key = Math.min(key, candidate);
      const glyph = entry.byKey.get(key);
      if (glyph && (!glyph.shape || glyph.shape.strokes.length)) {
        const face = this.starts().get(entry.date)! + glyph.page;
        const pageFace = this.faces()[face];
        const page = pageFace.kind === 'page' ? pageFace.page : 0;
        const trace = traceOf(glyph, this.painter.seed(entry.date, page));
        return { glyph, trace, stroke: 0, distance: 0, down: false };
      }
      this.pending.delete(key);
    }
    return null;
  }

  private placePen() {
    const pen = this.pen()?.nativeElement;
    if (!pen) return;
    const { x, y } = this.penAt;
    const lift = this.penLift;
    // The hand pivots at the wrist, so the barrel leans as the nib moves.
    const lean = Math.sin(x * 0.05) * 1.6 + Math.sin(y * 0.11) * 1.8 + lift * 3;
    pen.style.transform = `translate(${x}px, ${y}px)`;
    pen.style.setProperty('--lift', String(lift));
    pen.style.setProperty('--lean', `${lean}deg`);
  }

  // ---- Everything else ----

  protected async pickTheme() {
    const { ThemeDialog } = await import('./theme-dialog');
    this.dialog.open(ThemeDialog, {
      // Low and undimmed, so that the diary can be seen changing.
      position: { bottom: '64px' },
      backdropClass: 'clear-backdrop',
      maxWidth: 'min(660px, calc(100vw - 24px))',
      autoFocus: '[aria-pressed=true]',
    });
  }

  protected async pickDay() {
    if (!(await this.unlock())) return;
    const { DayPicker } = await import('./day-picker');
    const written = this.entries()
      .filter(hasContent)
      .map((entry) => entry.date);
    const picked = this.dialog.open(DayPicker, {
      data: { written, selected: this.activeDate() || this.today() },
      autoFocus: '.mat-calendar-body-active',
      restoreFocus: false,
    });
    picked.afterClosed().subscribe(async (date?: string) => {
      if (!date) {
        this.lockIfClosed();
        return;
      }
      if (this.store.locked()) return;
      if (!this.spread()) {
        this.activate(date);
        this.focusPaper();
        await this.turnTo(1);
      }
      this.goToDate(date);
    });
  }

  protected visibilityChanged() {
    if (document.visibilityState === 'hidden') {
      this.store.flush();
      this.sound.scribble(0);
      return;
    }
    if (this.ready()) this.lockWhenIdle();
    const today = dateKey(new Date());
    if (!this.ready() || today === this.today()) return;
    // The diary was left open overnight.
    this.today.set(today);
    if (!this.entries().some(({ date }) => date === today)) {
      this.entries.update((entries) =>
        [...entries, layOut(today, '', measureFallback)].sort((a, b) => (a.date < b.date ? -1 : 1)),
      );
      if (!this.turning()) this.paintSpread();
    }
  }
}
