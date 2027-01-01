// Build-regression guard: fail if the built app refers to a foreign host (see foreign-hosts.mjs).
// Run after `npm run build`.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CHECKED_FILES, foreignHosts } from './foreign-hosts.mjs'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const problems = readdirSync(dist, { recursive: true }).filter((f) => CHECKED_FILES.test(f)).flatMap((f) =>
  foreignHosts(readFileSync(join(dist, f), 'utf8')).map((host) => `${f} refers to ${host}`))

if (problems.length) {
  console.error('check-hosts FAILED: the browser must load nothing from other hosts. Serve the file from the app, or, '
    + 'if the address is only a link or a text, add the host to NAMED_ONLY in scripts/foreign-hosts.mjs.\n- ' + problems.join('\n- '))
  process.exit(1)
}
console.log('check-hosts OK')
