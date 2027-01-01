/**
 * Records the film for the README: the real app at /graph with the demo world, one picture per frame.
 *
 *   node scripts/film.mjs --out <folder> [--draft] [--at 0,7.5] [--from 6 --to 9] [--workers 3] [--keep]
 *
 * The page lives on a clock of its own (film-clock.mjs), which only moves when a frame has been taken. So the
 * speed of the machine does not matter: recorded from the same start, every picture is the same. Every worker
 * records a stretch of its own and runs through the time before it without drawing. From another start
 * a few pixels can differ by one step of brightness, which nobody sees.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { build, preview } from 'vite'
import { installClock } from './film-clock.mjs'
import { installScript, SECONDS, SHORT } from './film-script.mjs'
import { checkFfmpeg, ffmpeg, freshFolder } from './film-tools.mjs'

const { values: args } = parseArgs({
  options: {
    out: { type: 'string' },
    /** 640x360, ten pictures per second: to judge the movement. */
    draft: { type: 'boolean', default: false },
    /** Only these moments, as single pictures. */
    at: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    workers: { type: 'string', default: '3' },
    port: { type: 'string', default: '5311' },
    /** A running server to use instead of building the app. */
    url: { type: 'string' },
    /** Keep the single frames. */
    keep: { type: 'boolean', default: false },
    /** Join the frames that were kept, without recording. Needs the --draft, --from and --to they were made with. */
    join: { type: 'boolean', default: false },
  },
})
if (!args.out) throw new Error('--out <folder> is missing')

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = resolve(args.out)
const frames = join(out, 'frames')

/** The clock always ticks 60 times a second; a draft only draws fewer of the ticks. */
const FPS = 60
/** The film ends by fading into the time just before its start, so that it can be played in a loop. */
const LOOP = 0.6
/** Size of the finished film. */
const MEGABYTES = 9.3
/** CSS size of the page. Smaller than the film: text has to be readable in a README 800 px wide. */
const PAGE = { width: 1024, height: 576 }
const [width, height, every] = args.draft ? [640, 360, 6] : [1920, 1080, 1]
/** Like a laptop screen with this pixel density. */
const density = width / PAGE.width

async function serve() {
  if (args.url) return { url: args.url, close: () => {} }
  // vite.config.ts signs in to a configured backend, also for a preview. The film needs none.
  process.env.VITE_HIVEMEM_TOKEN = ''
  const outDir = mkdtempSync(join(out, 'app-'))
  const clean = () => rmSync(outDir, { recursive: true, force: true })
  try {
    await build({ root, logLevel: 'error', build: { outDir, emptyOutDir: true } })
    const server = await preview({
      root, logLevel: 'error', build: { outDir }, preview: { port: Number(args.port), strictPort: true, host: '127.0.0.1', proxy: {} },
    })
    return { url: `http://127.0.0.1:${args.port}`, close: async () => { await server.close(); clean() } }
  } catch (e) {
    clean()
    throw e
  }
}

const BROWSER = {
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    '--force-color-profile=srgb', '--hide-scrollbars'],
}

async function openPage(browser, url) {
  const context = await browser.newContext({
    viewport: PAGE, deviceScaleFactor: density, colorScheme: 'dark', locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block',
  })
  const page = await context.newPage()
  // Said again for the session that takes the pictures, or it would go back to a density of 1.
  const devtools = await context.newCDPSession(page)
  await devtools.send('Emulation.setDeviceMetricsOverride', { ...PAGE, deviceScaleFactor: density, mobile: false })
  page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 })
  page.on('response', r => { if (r.status() >= 400) console.error('page: not loaded:', r.status(), r.url()) })
  page.on('requestfailed', r => console.error('page: not loaded:', r.url()))
  await page.addInitScript(() => {
    localStorage.setItem('hivemem_mock', 'true')
    localStorage.setItem('hivemem_mock_world', 'demo')
    localStorage.setItem('hivemem_locale', 'en')
  })
  await page.addInitScript(installClock)
  await page.goto(`${url}/graph`)
  await page.evaluate(installScript, { lead: LOOP })
  await page.evaluate(() => window.__film.ready())
  return { page, devtools }
}

/** One worker failed: the others stop too. */
let stopped = false

/** Takes the pictures of these ticks, in order; tick 0 is LOOP seconds before the film. */
async function record(url, ticks, name) {
  const browser = await chromium.launch(BROWSER)
  try {
    const { page, devtools } = await openPage(browser, url)
    const started = performance.now()
    for (const tick of ticks) {
      if (stopped) return
      await page.evaluate(t => window.__film.seek(t), tick)
      const { data } = await devtools.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })
      writeFileSync(name(tick), Buffer.from(data, 'base64'))
    }
    const seconds = (performance.now() - started) / 1000
    console.log(`${ticks.length} pictures, ${(seconds / ticks.length).toFixed(2)} s each`)
  } catch (e) {
    stopped = true
    throw e
  } finally {
    await browser.close()
  }
}

const tickOf = seconds => Math.round((seconds + LOOP) * FPS)
const rate = FPS / every
const whole = !args.from && !args.to

async function recordAll() {
  const { url, close } = await serve()
  try {
    if (args.at) {
      const ticks = args.at.split(',').map(Number).sort((a, b) => a - b).map(tickOf)
      await record(url, ticks, tick => join(out, `at-${(tick / FPS - LOOP).toFixed(2).padStart(5, '0')}.png`))
      return
    }
    freshFolder(frames)
    const first = args.from ? tickOf(Number(args.from)) : 0
    const last = tickOf(args.to ? Number(args.to) : SECONDS)
    const ticks = []
    for (let tick = first; tick < last; tick += every) ticks.push(tick)
    const share = Math.ceil(ticks.length / Number(args.workers))
    const name = tick => join(frames, `${String((tick - first) / every).padStart(5, '0')}.png`)
    const parts = Array.from({ length: Number(args.workers) }, (_, i) => ticks.slice(i * share, (i + 1) * share))
    // All of them, so that no browser is left behind when one fails.
    const results = await Promise.allSettled(parts.filter(part => part.length).map(part => record(url, part, name)))
    const failed = results.find(r => r.status === 'rejected')
    if (failed) throw failed.reason
  } finally {
    await close()
  }
}

/** ffmpeg input: the frames from `start` on, `count` of them or all. */
const input = (start = 0, count = 0) => [
  '-framerate', String(rate), '-start_number', String(start), ...(count ? ['-t', String(count / rate)] : []), '-i', join(frames, '%05d.png')]
const COLOURS = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p'
// More bits for dark areas, or the night sky shows steps.
const H264 = ['-c:v', 'libx264', '-preset', 'veryslow', '-profile:v', 'high', '-aq-mode', '3', '-aq-strength', '1.1',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-an']
const START_FAST = ['-movflags', '+faststart']

function joinFrames() {
  if (!whole) {
    ffmpeg([...input(), '-vf', COLOURS, ...H264, '-crf', '18', ...START_FAST, join(out, 'part.mp4')])
    return
  }
  const lead = Math.round(LOOP * rate)
  const film = [...input(lead), ...input(0, lead), '-filter_complex',
    `[0:v]settb=AVTB[a];[1:v]settb=AVTB[b];[a][b]xfade=transition=fade:duration=${LOOP}:offset=${SECONDS - LOOP},${COLOURS}[v]`,
    '-map', '[v]', ...H264]
  if (args.draft) {
    ffmpeg([...film, '-crf', '18', ...START_FAST, join(out, 'draft.mp4')])
    return
  }
  // Two passes: the best picture that fits into the size.
  const log = mkdtempSync(join(tmpdir(), 'hivemem-film-'))
  try {
    const size = ['-b:v', String(Math.floor((MEGABYTES * 8e6) / SECONDS)), '-passlogfile', join(log, 'pass')]
    ffmpeg([...film, ...size, '-pass', '1', '-f', 'null', '-'])
    ffmpeg([...film, ...size, '-pass', '2', ...START_FAST, join(out, 'hivemem.mp4')])
  } finally {
    rmSync(log, { recursive: true, force: true })
  }

  ffmpeg([...input(lead), '-frames:v', '1', join(out, 'still.png')])
  const [from, to] = SHORT
  ffmpeg([...input(lead + from * rate, (to - from) * rate), '-vf', 'fps=20,scale=800:-1:flags=lanczos',
    '-c:v', 'libwebp_anim', '-quality', '70', '-compression_level', '6', '-loop', '0', join(out, 'short.webp')])
}

if (!args.at) checkFfmpeg()
if (args.join && !existsSync(frames)) throw new Error(`no frames in ${frames}: record with --keep first`)
mkdirSync(out, { recursive: true })
if (!args.join) await recordAll()
if (!args.at) {
  joinFrames()
  if (!args.keep && !args.join) rmSync(frames, { recursive: true })
}
