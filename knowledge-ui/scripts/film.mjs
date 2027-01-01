/**
 * Records the film for the README: the real app at /graph with the demo world, one picture per frame.
 *
 *   node scripts/film.mjs --out <folder> [--draft] [--at 0,7.5] [--from 6 --to 9] [--workers 3] [--keep]
 *
 * The page lives on a clock of its own (film-clock.mjs), which only moves when a frame has been taken. So the
 * speed of the machine does not matter, and the same second always gives the same picture. Every
 * worker records a stretch of its own: it runs through the time before it without drawing.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { build, preview } from 'vite'
import { installClock } from './film-clock.mjs'
import { installScript, SECONDS, SHORT } from './film-script.mjs'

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
    /** Join the frames that were kept, without recording. */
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
  const outDir = join(out, 'app')
  await build({ root, logLevel: 'error', build: { outDir, emptyOutDir: true } })
  const server = await preview({ root, logLevel: 'error', build: { outDir }, preview: { port: Number(args.port), strictPort: true, host: '127.0.0.1' } })
  return {
    url: `http://127.0.0.1:${args.port}`,
    close: async () => { await server.close(); rmSync(outDir, { recursive: true, force: true }) },
  }
}

async function openPage(url) {
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
      '--force-color-profile=srgb', '--hide-scrollbars'],
  })
  const context = await browser.newContext({
    viewport: PAGE, deviceScaleFactor: density, colorScheme: 'dark', locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block',
  })
  const page = await context.newPage()
  // Said again for the session that takes the pictures, or it would go back to a density of 1.
  const devtools = await context.newCDPSession(page)
  await devtools.send('Emulation.setDeviceMetricsOverride', { ...PAGE, deviceScaleFactor: density, mobile: false })
  page.on('pageerror', e => { console.error('page:', e.message); process.exitCode = 1 })
  await page.addInitScript(() => {
    localStorage.setItem('hivemem_mock', 'true')
    localStorage.setItem('hivemem_mock_world', 'demo')
    localStorage.setItem('hivemem_locale', 'en')
  })
  await page.addInitScript(installClock)
  await page.goto(`${url}/graph`)
  await page.evaluate(installScript, { lead: LOOP })
  await page.evaluate(() => window.__film.ready())
  return { browser, page, devtools }
}

/** Takes the pictures of these ticks, in order; tick 0 is LOOP seconds before the film. */
async function record(url, ticks, name) {
  const { browser, page, devtools } = await openPage(url)
  const started = performance.now()
  for (const tick of ticks) {
    await page.evaluate(t => window.__film.seek(t), tick)
    const { data } = await devtools.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })
    writeFileSync(name(tick), Buffer.from(data, 'base64'))
  }
  const seconds = (performance.now() - started) / 1000
  console.log(`${ticks.length} pictures, ${(seconds / ticks.length).toFixed(2)} s each`)
  await browser.close()
}

function ffmpeg(...options) {
  const { status } = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...options], { stdio: 'inherit' })
  if (status) throw new Error('ffmpeg failed')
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
    rmSync(frames, { recursive: true, force: true })
    mkdirSync(frames)
    const first = args.from ? tickOf(Number(args.from)) : 0
    const last = tickOf(args.to ? Number(args.to) : SECONDS)
    const ticks = []
    for (let tick = first; tick < last; tick += every) ticks.push(tick)
    const share = Math.ceil(ticks.length / Number(args.workers))
    const name = tick => join(frames, `${String((tick - first) / every).padStart(5, '0')}.png`)
    const parts = Array.from({ length: Number(args.workers) }, (_, i) => ticks.slice(i * share, (i + 1) * share))
    await Promise.all(parts.filter(part => part.length).map(part => record(url, part, name)))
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
    ffmpeg(...input(), '-vf', COLOURS, ...H264, '-crf', '18', ...START_FAST, join(out, 'part.mp4'))
    return
  }
  const lead = Math.round(LOOP * rate)
  const film = [...input(lead), ...input(0, lead), '-filter_complex',
    `[0:v]settb=AVTB[a];[1:v]settb=AVTB[b];[a][b]xfade=transition=fade:duration=${LOOP}:offset=${SECONDS - LOOP},${COLOURS}[v]`,
    '-map', '[v]', ...H264]
  if (args.draft) {
    ffmpeg(...film, '-crf', '18', ...START_FAST, join(out, 'draft.mp4'))
    return
  }
  // Two passes: the best picture that fits into the size.
  const size = ['-b:v', String(Math.floor((MEGABYTES * 8e6) / SECONDS)), '-passlogfile', join(out, 'pass')]
  ffmpeg(...film, ...size, '-pass', '1', '-f', 'null', '-')
  ffmpeg(...film, ...size, '-pass', '2', ...START_FAST, join(out, 'hivemem.mp4'))
  for (const file of readdirSync(out)) if (file.startsWith('pass')) rmSync(join(out, file))

  ffmpeg(...input(lead), '-frames:v', '1', join(out, 'still.png'))
  const [from, to] = SHORT
  ffmpeg(...input(lead + from * rate, (to - from) * rate), '-vf', 'fps=20,scale=800:-1:flags=lanczos',
    '-c:v', 'libwebp_anim', '-quality', '70', '-compression_level', '6', '-loop', '0', join(out, 'short.webp'))
}

mkdirSync(out, { recursive: true })
if (!args.join) await recordAll()
if (!args.at) {
  joinFrames()
  if (!args.keep) rmSync(frames, { recursive: true })
}
