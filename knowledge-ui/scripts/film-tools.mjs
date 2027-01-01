/** What film.mjs needs from the system: ffmpeg, and folders that it may empty. */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Throws unless ffmpeg ran to its end: also when it is missing or was killed. */
export function ffmpeg(options, command = 'ffmpeg') {
  const { error, status, signal } = spawnSync(command, ['-hide_banner', '-loglevel', 'error', '-y', ...options], { stdio: 'inherit' })
  if (error) throw new Error(`${command} could not be started: ${error.message}`)
  if (status !== 0) throw new Error(signal ? `${command} was stopped by ${signal}` : `${command} failed with status ${status}`)
}

/** Before an hour of recording: is everything there to join the frames? */
export function checkFfmpeg(command = 'ffmpeg') {
  const { error, status, stdout } = spawnSync(command, ['-hide_banner', '-encoders'], { encoding: 'utf8' })
  if (error || status !== 0) throw new Error(`${command} is needed to join the frames, but does not run`)
  const missing = ['libx264', 'libwebp_anim'].filter(name => !new RegExp(`\\s${name}\\s`).test(stdout))
  if (missing.length) throw new Error(`${command} was built without ${missing.join(' and ')}`)
}

const MARKER = '.hivemem-film'

/** An empty folder for the frames. One with files that are not from an earlier recording is left alone. */
export function freshFolder(path) {
  if (existsSync(path)) {
    if (readdirSync(path).length && !existsSync(join(path, MARKER))) {
      throw new Error(`${path} holds files that are not from this script: choose another --out`)
    }
    rmSync(path, { recursive: true })
  }
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, MARKER), '')
}
