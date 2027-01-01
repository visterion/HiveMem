import type { Theme } from '../../stores/prefs'

export interface MailColors { text: string; quote: string; link: string; background: string }

/**
 * The mail iframe is a separate document and cannot see the app's CSS variables, so the values of
 * --text-0, --text-1, --cyber-text and --bg-2 are repeated here; emlTab.spec.ts keeps them in step.
 */
export const MAIL_COLORS: Record<Theme, MailColors> = {
  dark: { text: '#EFE7DA', quote: '#B9BCD3', link: '#9DB1FF', background: '#101A45' },
  light: { text: '#070C29', quote: '#3B4166', link: '#2C44B8', background: '#FFFFFF' },
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Where a picture comes from in a mail: an address on the web, also relative to the mail's own <base>. */
function isRemote(address: string, base?: string): boolean {
  if (/^\s*[\\/]{2}/.test(address)) return true
  try {
    return /^https?:$/.test(new URL(address, base).protocol)
  } catch {
    return false
  }
}

function hasRemoteCssImage(css: string): boolean {
  // Remote style sheets and fonts stay blocked, so they are no reason to offer the pictures.
  const pictures = css.replace(/@import[^;]*;?|@font-face\s*\{[^}]*\}/gi, '')
  return [...pictures.matchAll(/url\(\s*["']?([^"')]+)|image-set\(\s*["']([^"']+)/gi)].some((m) => isRemote(m[1] ?? m[2]))
}

/**
 * The policy covers requests, but not connections opened ahead of use (<link rel=preconnect>), and a
 * frame with srcdoc is a page of its own in which a <link> hides escaped. So both, and the other
 * elements that hold pages, become <param>: empty, invisible and without effect.
 * Working on the text is safe here: HTML makes such an element only from "<", the plain letters of
 * the name and then a space, "/" or ">", wherever it stands. Escapes do not count, and a NUL or any
 * other character makes it a different element.
 */
function withoutLinksAndFrames(html: string): string {
  return html.replace(/<(?:link|i?frame|object|embed)(?=[\s/>])/gi, '<param')
}

/** Whether the mail shows pictures from the web. Parsing with DOMParser loads and runs nothing. */
export function hasRemoteImages(html?: string | null): boolean {
  if (!html) return false
  const doc = new DOMParser().parseFromString(withoutLinksAndFrames(html), 'text/html')
  const base = doc.querySelector('base[href]')?.getAttribute('href') ?? undefined
  for (const el of doc.querySelectorAll('img, source, input, video, image, [background], [style], style')) {
    const values = ['src', 'poster', 'background', 'xlink:href', ...(el.localName === 'image' ? ['href'] : [])]
      .map((name) => el.getAttribute(name))
    const candidates = (el.getAttribute('srcset') ?? '').split(/,\s+|,(?=https?:)/).map((c) => c.trim().split(/\s+/)[0])
    if ([...values, ...candidates].some((v) => v && isRemote(v, base))) return true
    if (hasRemoteCssImage(el.localName === 'style' ? el.textContent ?? '' : el.getAttribute('style') ?? '')) return true
  }
  return false
}

export interface MailAttachment { contentId?: string | null; mimeType?: string; content?: unknown }

/** A picture can be named any number of times, and each time its data is written out. In characters. */
const MAX_EMBEDDED = 50_000_000

// Only where a picture is named: in an attribute or in url(). Text about a "cid:" address stays.
const CID = /([\s"'/](?:src|srcset|poster|background|(?:xlink:)?href)\s*=\s*["']?|url\(\s*(?:["']|&quot;|&#39;)?)cid:([^"'()<>\s]+?)(?=&quot;|&#39;|["'()<>\s]|$)/gi

/** Pictures sent along with the mail are named by "cid:" addresses, which no browser can load. */
function embedPictures(html: string, attachments: MailAttachment[] = []): string {
  const pictures = new Map(attachments
    .filter((a) => a.contentId && /^image\/[\w.+-]+$/i.test(a.mimeType ?? '') && typeof a.content === 'string')
    .map((a) => [a.contentId!.replace(/^<|>$/g, ''), `data:${a.mimeType};base64,${a.content}`]))
  if (!pictures.size) return html
  let embedded = 0
  return html.replace(CID, (address, before: string, id: string) => {
    let name = id
    try { name = decodeURIComponent(id) } catch { /* not encoded */ }
    const picture = pictures.get(name) ?? pictures.get(id)
    if (!picture || embedded + picture.length > MAX_EMBEDDED) return address
    embedded += picture.length
    return before + picture
  })
}

/**
 * Builds the srcdoc of the sandboxed mail iframe.
 * HTML mails are written for a light page (often with fixed dark text colours), so they get light
 * paper in both themes; plain text follows the theme.
 * The referrer meta comes first: WebKit does not apply the iframe's referrerpolicy to requests
 * from inside a srcdoc document, so remote images would learn the app's address.
 * Nothing is loaded from the web unless remoteImages is set, and then only pictures: opening a mail
 * must not tell its sender. What the policy does not cover is taken out (withoutLinksAndFrames) or, for
 * the early name lookup of links, switched off.
 */
export function mailDocument(
  mail: { html?: string | null; text?: string | null; attachments?: MailAttachment[] }, theme: Theme, remoteImages = false,
): string {
  const c = MAIL_COLORS[mail.html ? 'light' : theme]
  const body = mail.html
    ? embedPictures(withoutLinksAndFrames(String(mail.html)), mail.attachments)
    : `<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-family:inherit;margin:0">${escapeHtml(String(mail.text ?? ''))}</pre>`
  return `<!doctype html><html><head><meta name="referrer" content="no-referrer">`
    + `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; `
    + `img-src data:${remoteImages ? ' https: http:' : ''}; font-src data:; media-src data:">`
    + `<meta http-equiv="x-dns-prefetch-control" content="off"><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank">`
    + `<style>body{margin:0;padding:16px;font-family:system-ui,sans-serif;font-size:15px;line-height:1.55;`
    + `color:${c.text};background:${c.background};overflow-wrap:break-word}`
    + `blockquote{border-left:2px solid ${c.quote};margin:12px 0;padding-left:12px;color:${c.quote}}`
    + `img{max-width:100%}a{color:${c.link}}</style></head><body>${body}</body></html>`
}
