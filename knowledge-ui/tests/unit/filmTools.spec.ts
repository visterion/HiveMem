// @vitest-environment node
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkFfmpeg, ffmpeg, freshFolder } from '../../scripts/film-tools.mjs'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'film-tools-')) })
afterEach(() => rmSync(dir, { recursive: true }))

/** Stands in for ffmpeg. */
function program(script: string): string {
  const path = join(dir, 'fake')
  writeFileSync(path, `#!/bin/sh\n${script}\n`)
  chmodSync(path, 0o755)
  return path
}

describe('ffmpeg of the film', () => {
  it('only a run to the end is a success', () => {
    expect(() => ffmpeg([], program('exit 0'))).not.toThrow()
    expect(() => ffmpeg([], program('exit 3'))).toThrow('status 3')
    expect(() => ffmpeg([], program('kill -9 $$'))).toThrow('SIGKILL')
    expect(() => ffmpeg([], join(dir, 'missing'))).toThrow('could not be started')
  })

  it('is checked before the recording', () => {
    const both = "echo ' V....D libx264   H.264'; echo ' V....D libwebp_anim   WebP'"
    expect(() => checkFfmpeg(program(both))).not.toThrow()
    expect(() => checkFfmpeg(program("echo ' V....D libx264rgb   H.264'"))).toThrow('without libx264 and libwebp_anim')
    expect(() => checkFfmpeg(join(dir, 'missing'))).toThrow('does not run')
  })
})

describe('folder for the frames', () => {
  it('is emptied only if it is from the script', () => {
    const own = join(dir, 'own')
    freshFolder(own)
    writeFileSync(join(own, '00000.png'), '')
    freshFolder(own)
    expect(readdirSync(own).filter(f => f.endsWith('.png'))).toEqual([])

    const foreign = join(dir, 'foreign')
    mkdirSync(foreign)
    writeFileSync(join(foreign, 'holiday.png'), '')
    expect(() => freshFolder(foreign)).toThrow('not from this script')
    expect(existsSync(join(foreign, 'holiday.png'))).toBe(true)
  })
})
