import type { Theme } from '../../stores/prefs'

export interface MailColors { text: string; quote: string; link: string; background: string }

/**
 * The mail iframe is a separate document and cannot see the app's CSS variables, so the values of
 * --text-0, --text-1, --cyber-text and --bg-2 are repeated here; emlTab.spec.ts keeps them in step.
 */
export const MAIL_COLORS: Record<Theme, MailColors> = {
  dark: { text: '#ECEAE3', quote: '#A7AEBD', link: '#46D6E0', background: '#12161F' },
  light: { text: '#211D16', quote: '#5A5446', link: '#0E6670', background: '#FFFFFF' },
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Builds the srcdoc of the sandboxed mail iframe.
 * HTML mails are written for a light page (often with fixed dark text colours), so they get light
 * paper in both themes; plain text follows the theme.
 * The referrer meta comes first: WebKit does not apply the iframe's referrerpolicy to requests
 * from inside a srcdoc document, so remote images would learn the app's address.
 */
export function mailDocument(mail: { html?: string | null; text?: string | null }, theme: Theme): string {
  const c = MAIL_COLORS[mail.html ? 'light' : theme]
  const body = mail.html
    ? String(mail.html)
    : `<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-family:inherit;margin:0">${escapeHtml(String(mail.text ?? ''))}</pre>`
  return `<!doctype html><html><head><meta name="referrer" content="no-referrer"><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank">`
    + `<style>body{margin:0;padding:16px;font-family:system-ui,sans-serif;font-size:15px;line-height:1.55;`
    + `color:${c.text};background:${c.background};overflow-wrap:break-word}`
    + `blockquote{border-left:2px solid ${c.quote};margin:12px 0;padding-left:12px;color:${c.quote}}`
    + `img{max-width:100%}a{color:${c.link}}</style></head><body>${body}</body></html>`
}
