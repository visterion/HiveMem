// The browser must load nothing from other hosts: no fonts, scripts, styles or pictures. This
// lists the addresses of foreign hosts in a file, except hosts that are only ever named.
// It is a guard against mistakes, not a proof: an address put together at run time, for example, is not
// found. What the pages really ask for is tested in tests/e2e/noForeignRequests.spec.ts.

// Links a user can follow, names of standards, and addresses in messages and comments of libraries.
// Nothing is loaded from them. Before adding a host, check that this is true for it.
const NAMED_ONLY = new Set([
  'www.w3.org', 'ns.adobe.com', 'www.apache.org', 'www.xfa.org', // XML namespaces
  'www.openstreetmap.org', // link in the photo viewer
  'example.com', 'www.example.com', // sample data
  'bit.ly', 'devtools.vuejs.org', 'fb.me', 'github.com', 'jcgt.org', 'reactjs.org', 'rolldown.rs', 'stuk.github.io',
  'vuejs.org', 'www.pixijs.com', // messages and comments of libraries
  'docs.tresjs.org', 'raw.githubusercontent.com', // entry of TresJS in the Vue developer tools
])

// A name with a dot, or an IP address.
const HOST = String.raw`((?:[a-z0-9-]+\.)+[a-z]{2,}(?![a-z0-9-])|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:.]+\])`
const USER = String.raw`(?:[^\s/"'${'`'}@<>]*@)?`

// With a scheme (also escaped as in JSON), or "//host/..." where a value starts.
const ADDRESS = new RegExp(String.raw`(?:\b(?:https?|wss?):(?:\\?\/){2}|(?<=["'${'`'}(=]\s*)\/\/)${USER}${HOST}`, 'gi')

/** In style sheets and pages every address in url(), @import, src or link loads something. */
const LOADS = new RegExp(String.raw`(?:url\(\s*["']?|@import\s+["']|<(?:script|img|iframe|source)\b[^>]*\bsrc(?:set)?\s*=\s*["']?|<link\b[^>]*\bhref\s*=\s*["']?)\s*(?:https?:)?\/\/${USER}${HOST}`, 'gi')

/** @returns {string[]} the foreign hosts that the text refers to, without duplicates */
export function foreignHosts(text) {
  const hosts = new Set([...text.matchAll(LOADS)].map((m) => m[1].toLowerCase()))
  for (const m of text.matchAll(ADDRESS)) {
    const host = m[1].toLowerCase()
    if (!NAMED_ONLY.has(host)) hosts.add(host)
  }
  return [...hosts]
}

export const CHECKED_FILES = /\.(?:[cm]?[jt]sx?|vue|css|html|svg|json|webmanifest)$/
