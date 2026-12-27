# Diary

A personal diary that looks and feels like a real one. You type, and a fountain pen writes your words by hand on the page, scratching as it goes. Pages turn, the cover locks, and everything you write is encrypted in your browser.

![An open diary with handwritten text, a reply in green ink, and a fountain pen](docs/writing.jpg)

## What it does

- **Writes by hand.** A pen follows every letter stroke by stroke, with sounds to match. Pages and the cover turn like paper and board.
- **Lets you draw.** Five inks, three nibs, an eraser and undo.
- **Holds photos and videos.** They are stuck onto the page, and the handwriting flows around them. Move, turn, resize, frame and caption them, or see them all in the photo album.
- **Changes its look.** Five diaries to choose from: Heirloom, Midnight, Wildflower, Field notes and Indigo waves.
- **Locks.** A passcode encrypts everything. The diary locks when you close it, or after five minutes without use.
- **Backs itself up.** Encrypted copies can go to a folder you choose, or you can download one.
- **Writes and draws back.** With a language model running on your own computer, the diary can reply to an entry, look at your drawings and photos, or turn a day or a week into pictures.
- **Lets go.** Burn, tear up, crumple or shred a page. It is deleted for good.

| A day as a picture story | Letting go of a page |
| --- | --- |
| ![Four hand-drawn panels with captions](docs/story.jpg) | ![A diary page on fire](docs/burning.jpg) |

## Getting started

You need [Node.js](https://nodejs.org) 22.22.3 or later in the 22 line, 24.15 or later in the 24 line, or 26 and up.

```bash
npm install
npm start
```

Open <http://localhost:4200>, click the cover and choose a passcode of at least 8 characters.

> [!WARNING]
> There is no way to recover a forgotten passcode. Without it, neither the diary nor its backups can be read.

### Letting the diary write back (optional)

Replies and pictures come from [Ollama](https://ollama.com), a free program that runs language models on your computer.

1. Install and start Ollama.
2. Get the model the diary prefers: `ollama pull qwen3.5:4b` (3.3 GB).
3. Write something, then press <kbd>Ctrl</kbd>+<kbd>Enter</kbd> or use the quill button.

If that model is missing, the diary uses another one you have installed. Looking at pictures needs a model that can see images. The first reply can take a minute while the model loads.

This works when the diary is opened on `localhost`. To use it from another address, add that address to Ollama's `OLLAMA_ORIGINS` setting.

The model is small and makes mistakes. Don't rely on it for advice or in an emergency.

### Adding photos and videos

Use the picture button, drag files onto a page, or paste a picture. Click one to select it, then drag it or use the handles and buttons around it. On a touch screen, tap first and then drag. Double-click to see it large or play it.

| | Photos | Videos |
| --- | --- | --- |
| Which | Whatever your browser can open. Edge and Chrome can't open HEIC. | Whatever your browser can play, up to 150 MB |
| What is kept | A copy of at most 2048 pixels a side | The file as it is |
| Hidden details, such as where it was taken | Removed | **Kept** |

## Privacy and your data

- **Where it lives.** Entries stay in this browser, in IndexedDB. There is no account and no server that receives them. Clearing the site's data deletes the diary, so set up a backup.
- **How it is encrypted.** Photos and videos are encrypted too. The passcode is stretched with PBKDF2-SHA-256 (600,000 rounds) and unlocks a random key. Everything is encrypted with AES-256-GCM, and the dates of entries are hidden too.
- **What isn't encrypted.** The chosen theme, the sound setting, and whether you have asked for a reply before. The number and sizes of photos and videos can be seen. A copy you save from the viewer is an ordinary file.
- **What the model sees.** The open day, up to five written days before it, your drawings, and up to two photos or video stills from the open day, or the past week for "My week in pictures". They go unencrypted to Ollama at `127.0.0.1` and nowhere else. Ollama's cloud models are never used.
- **What goes online.** The page loads its interface fonts and icons from Google Fonts. Your writing is never part of that.

### Backups

| | Automatic backup | Download a backup |
| --- | --- | --- |
| Where | ⋮ menu → Automatic backup | ⋮ menu → Download a backup |
| When | Within about two minutes of a change, and when the diary closes | When you ask |
| Works in | Edge and Chrome on a computer | Any browser that opens the diary |
| Keeps | The latest 14 files and the last of each month | Whatever you keep |

Automatic backups store each photo and video once, as separate files in the same folder. Keep them together, and choose the whole folder when you restore. A downloaded backup has everything in one file, which ends in `.diary` when there are photos.

To bring entries back, choose **Restore a backup** and enter the passcode the backup was made with. Restoring adds to what is there and does not remove anything.

When you let go of a page, it can also be removed from the automatic backups in your folder. Downloaded files, and older versions kept by a sync service, are not changed.

## Development

| Command | What it does |
| --- | --- |
| `npm start` | Runs the app at `localhost:4200` and reloads on changes |
| `npm test` | Runs the unit tests with Vitest |
| `npm run build` | Builds for production into `dist/` |
| `npm run serve:ssr:diary` | Serves that build at `localhost:4000` |

The production server only answers to host names it knows. To try it locally, set `NG_ALLOWED_HOSTS=localhost` first. Encryption needs HTTPS anywhere other than `localhost`.

It is built with Angular 22 and Angular Material. The book, pen and pages are drawn on canvas, and the sounds are generated with Web Audio.

### Where things are

Everything is in [`src/app/diary`](src/app/diary), with colours for the desk, pen and controls in [`src/themes.scss`](src/themes.scss).

| Part | Files |
| --- | --- |
| The book itself: pages, typing, pen, drawing | `diary-book.*` |
| Handwriting and page layout | `hand.ts`, `ink.ts`, `layout.ts` |
| Paper, covers and themes | `paper.ts`, `texture.ts`, `themes.ts`, `page-turn.ts` |
| Drawings | `sketch.ts` |
| Photos and videos | `media.ts`, `prints.ts`, `media-*.ts`, `album-dialog.ts` |
| Encryption and storage | `vault.ts`, `diary-store.ts`, `records.ts` |
| Backups | `backup.ts`, `backup-file.ts`, `auto-backup.ts` |
| Replies and pictures | `companion.ts`, `look.ts`, `illustrate.ts`, `doodles.ts` |
| Destroying pages | `discard.ts` |
| Sounds | `diary-sound.ts` |

Two files are generated, so change them through their scripts:

```bash
node tools/hand-font/build.mjs   # hand-font.data.ts, from the font in the same folder
node tools/doodles/build.mjs     # doodles.data.ts, downloads about 45 MB
```

## Credits

- The doodles the diary draws are by players of [Quick, Draw!](https://github.com/googlecreativelab/quickdraw-dataset), made available by Google under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). A selection was made, and the lines are smoothed and scaled.
- The handwriting is based on EMS Qwandry, under the [SIL Open Font License](tools/hand-font/OFL.txt).
