# The Film in the README

The film shows the real app at `/graph` with an invented world. It is recorded by a script, so it can be
made again whenever the look of the app changes.

```
cd knowledge-ui
npm ci
npx playwright install chromium     # once
node scripts/film.mjs --out /tmp/hivemem-film
```

Needed: `ffmpeg` with libx264 and libwebp; no internet access, the app brings its fonts. No graphics card: the
browser draws on the processor. The script builds the app, serves it on port 5311, and leaves three files in
the folder: `hivemem.mp4` (1920 x 1080, 60 fps), `still.png` (its first picture) and `short.webp` (800 px
wide, for places that cannot play a video). The single frames take about 4 GB there until the film is done.
A full run takes about 25 minutes on three processor cores.

| Option | Use |
|---|---|
| `--draft` | 640 x 360 with 10 pictures per second, in a minute or less: to judge the movement |
| `--at 0,7.5` | only these seconds, as single pictures |
| `--from 6 --to 9` | only this part |
| `--workers 4` | how many browsers record at the same time, each a part of its own |
| `--url http://…` | use a running server instead of building the app |
| `--port 5311` | another port for the app, when this one is in use |
| `--keep` | keep the single frames |
| `--join` | join the kept frames again, without recording, and keep them; give the same `--draft`, `--from` and `--to` as when they were recorded |

## How it works

- **`scripts/film-script.mjs`** is the film: what happens when, the camera, the pointer, the end title. Pointer
  and title lie on top of the page. The script also hides the buttons at the lower edge, gives the names in the
  3D view a stronger shadow, and steers the camera except for the flight to the first cell. The flight from realm to realm is slower than in the
  app and swings further out.
- **`scripts/film-clock.mjs`** replaces every clock of the page (timers, dates, animation frames, CSS
  animations) and its random numbers. Time only moves on when a frame has been taken. So the speed of the
  machine does not matter. Two recordings from the same start give identical pictures; from different starts, as
  with several workers, there is no visible difference.
- **The demo world** is `knowledge-ui/src/data/demoWorld.ts` with the texts in `demoNotes.ts`: about 400 notes in
  8 realms, all invented, the same on every start. To look at it in the browser, set
  `localStorage.hivemem_mock = 'true'` and `localStorage.hivemem_mock_world = 'demo'` and reload. Never add
  notes from a real instance to it.
- The film ends by fading into the moment before its first picture, so that it can run in a loop.

The README shows `documentation/media/hivemem-film.webp` (the whole film, 800 px, 15 pictures per second) and links to
`hivemem-film.mp4` beside it. After a new recording, replace both and the first picture `hivemem-film.jpg`. Single frames and
drafts are not committed.
