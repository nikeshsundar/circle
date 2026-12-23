# Circe

**Draw on your screen and the drawing becomes real.**

Hold **Ctrl + Alt + Z**, draw over anything with the mouse, let go.

| Draw | and |
| --- | --- |
| a line from one window to another | a rope ties them together. Drag one and it pulls the other |
| a line across a rope | the rope is cut |
| an X on a window | it closes. You have 1.5 seconds to press Esc |
| an arrow on a window | it flies there: left or right half, a corner, up to fill the screen, down to minimise |
| a circle with a 5 in it | a five-minute timer. Any number from 1 to 999 |
| a circle round some words | the words are copied, even out of a picture |
| a box | a sticky note, stuck to that window. Close the document, open it next week, and the note is back |
| a scribble over something you drew | it is gone |
| anything else | chalk, which stays on the window you drew it on |

Before anything happens, Circe says what it understood. **Esc** takes it back.

Tap the key instead of holding it and drawing stays on until you tap it again.
Clicking the icon by the clock does the same.

No AI key, no account, no internet. Everything stays on your PC.

## Start it

Windows 10 or 11, with [Node](https://nodejs.org) 20 or newer.

```
npm install
npm run build
npm start
```

`npm run package` makes an installer in `release/`.

The first starts can be slow while a virus scanner looks at the new files.

## Good to know

- **Closing is asking.** An X does what the window's own X does, so a program
  with unsaved work still asks about it.
- Windows does not let Circe touch programs that run as administrator.
- A window that fills the screen is not pulled by a rope.
- Notes are plain text in `%APPDATA%/circe/notes.json`. In a browser, a note
  belongs to the page it was put on and shows only while that tab is in front.
  The same goes for folders in Explorer and files in Notepad or VS Code.
- Another key: change `hotkey` in `%APPDATA%/circe/settings.json`, for example
  to `"Control+Alt+D"`, and start Circe again.
- Copying words uses the reader built into Windows, in the languages installed
  there.

## How it works

`src/shared` is the magic and knows nothing about Windows or Electron, which is
why nearly all of it can be tested without either.

| | |
| --- | --- |
| `shapes.ts` | what a drawing looks like, by measuring the ink |
| `digits.ts` | reads a handwritten number, with a network of 40 neurons |
| `spells.ts` | what the shape means, given what it was drawn on |
| `world.ts` | everything that has become real, and keeping it in place |
| `tether.ts`, `rope.ts` | who pulls whom, and how a rope hangs and swings |

`src/main` talks to Windows, `src/renderer` is the see-through layer you draw on.

There is no keyboard hook. Circe asks Windows for its one hotkey, plus Esc while
you are drawing.

`npm test` runs the tests. A simulated shaky hand draws every shape hundreds of
times, and the number reader is tried on the handwriting of people it has never
seen: it gets 97.8 of 100 digits right.

## Credits

The number reader learned from *Pen-Based Recognition of Handwritten Digits* by
E. Alpaydin and F. Alimoglu, UCI Machine Learning Repository, CC BY 4.0.
`tests/digits.json` is a sample of it. To train it again:
`python scripts/train-digits.py <folder with the data>`.
