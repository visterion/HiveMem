<script setup lang="ts">
import { computed } from 'vue'
import MarkdownIt from 'markdown-it'
import * as markdownItKatexNs from '@vscode/markdown-it-katex'
import 'katex/dist/katex.min.css'
import hljs from 'highlight.js'
import 'highlight.js/styles/github-dark.css'

const props = defineProps<{ content: string }>()

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: false,
  highlight(str, lang) {
    if (lang && hljs.getLanguage(lang)) {
      try { return `<pre class="hl"><code class="hljs">${hljs.highlight(str, { language: lang }).value}</code></pre>` } catch {}
    }
    return ''
  }
})

// Runs inside the markdown-it parse pipeline (respects code spans/fences and
// emits HTML through the renderer), instead of pre-injecting KaTeX HTML into
// the raw source before parsing — which corrupted code spans (`` `$HOME` ``)
// and plain-text dollar amounts ("$50 and $60") by treating them as math
// delimiters, and then got HTML-escaped anyway because `html:false`.
//
// This package is CJS with a TS-style `export default`, and the interop wrapping
// differs by toolchain — sometimes single (`{ default: fn }`), sometimes double
// (Vite's dev-time esbuild prebundling emits `export default require()`, so the
// namespace is `{ default: { default: fn } }`). A single `.default` unwrap left
// an object, and `md.use()` threw "plugin.apply is not a function". Peel
// `.default` until we actually reach the plugin function — robust across Vite
// dev prebundling, the production build, and Vitest.
function resolvePlugin(mod: unknown): (md: MarkdownIt, options?: unknown) => MarkdownIt {
  let cur: unknown = mod
  while (cur && typeof cur !== 'function' && typeof (cur as { default?: unknown }).default !== 'undefined') {
    cur = (cur as { default?: unknown }).default
  }
  return cur as (md: MarkdownIt, options?: unknown) => MarkdownIt
}
md.use(resolvePlugin(markdownItKatexNs), { throwOnError: false })

// DocInfoTab rewrites [page=N] OCR markers into markdown `---` thematic breaks
// before handing us the content (see textContent there). Tag the rendered <hr>
// with a page-separator class/data-test hook so it reads as a page break instead
// of a generic rule, without needing `html:true` (which would reopen the
// code-span/dollar-amount corruption this component's KaTeX handling works
// around — see the comment above).
md.renderer.rules.hr = () => '<hr class="page-sep" data-test="page-sep">\n'

// Cell text can come from mails and web pages. Loading an image from there would tell its host
// that the cell was opened, so only our attachments and embedded raster images are fetched; any
// other one becomes a link. Our origin alone is not enough: an address there may redirect
// elsewhere, and cell text must not be able to call any other endpoint. The URL parser decides, because it reads tabs, backslashes, "//host" and
// upper case the way the browser would.
const RASTER_DATA = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp)[;,]/i
const ATTACHMENT = /^\/api\/attachments\/[\w-]+\/(?:content|thumbnail)$/
function isSafeImage(url: URL): boolean {
  if (url.protocol === 'data:') return RASTER_DATA.test(url.href)
  if (url.protocol === 'blob:') return true
  return url.origin === location.origin && !url.username && !url.password && ATTACHMENT.test(url.pathname)
}
// markdown-it percent-encodes control characters and backslashes; no honest image address has them.
const DISGUISED = /[\\\x00-\x1f\x7f]|%(?:[01][\da-f]|5c|7f)/i
function parseUrl(src: string): URL | null {
  if (DISGUISED.test(src)) return null
  try { return new URL(src, document.baseURI) } catch { return null }
}
const renderImage = md.renderer.rules.image!
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const url = parseUrl(tokens[idx].attrGet('src') ?? '')
  if (url && isSafeImage(url)) return renderImage(tokens, idx, options, env, self)
  const alt = self.renderInlineAsText(tokens[idx].children ?? [], options, env).trim()
  const host = url?.host ?? ''
  const text = md.utils.escapeHtml(alt && host ? `${alt} (${host})` : alt || host)
  const depth = tokens.slice(0, idx).reduce((n, tk) => n + (tk.type === 'link_open' ? 1 : tk.type === 'link_close' ? -1 : 0), 0)
  if (!url || !/^https?:$/.test(url.protocol) || depth) return text
  return `<a href="${md.utils.escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer">${text}</a>`
}

const html = computed(() => md.render(props.content || ''))
</script>

<template>
  <article class="md" v-html="html" />
</template>

<style scoped>
.md { width:100%; max-width:720px; margin:0 auto; font-family:var(--font-sans); font-size:var(--fs-body); line-height:1.6;
  color:var(--text-0); overflow-wrap:break-word; }
.md :deep(:is(h1, h2, h3, h4)) { font-family:var(--font-display); line-height:1.25; margin:1.4em 0 .5em; }
.md :deep(h1) { font-size:var(--fs-h2); }
.md :deep(h2) { font-size:var(--fs-h3); }
.md :deep(:is(h3, h4, h5, h6)) { font-size:var(--fs-body); }
.md :deep(:is(h1, h2)) { border-bottom:1px solid var(--line-2); padding-bottom:6px; }
.md :deep(> :first-child) { margin-top:0; }
.md :deep(:is(p, ul, ol, pre, blockquote, table)) { margin:0 0 1em; }
.md :deep(:is(ul, ol)) { padding-left:1.5em; }
.md :deep(a) { color:var(--cyber-text); }
.md :deep(pre) { background:var(--bg-3); border:1px solid var(--line); padding:12px 14px; border-radius:var(--radius-sm); overflow-x:auto; font-size:var(--fs-small); }
/* highlight.js/github-dark needs a dark block in both themes */
.md :deep(pre.hl) { background:#0b0b15; color:#e6edf3; }
.md :deep(pre.hl code.hljs) { padding:0; background:none; }
.md :deep(:is(code, pre)) { font-family:var(--font-mono); }
.md :deep(blockquote) { border-left:3px solid var(--honey); margin-left:0; padding-left:14px; color:var(--text-1); }
.md :deep(blockquote > :last-child) { margin-bottom:0; }
.md :deep(code):not(pre code) { background:var(--bg-3); border:1px solid var(--line); padding:1px 5px; border-radius:4px; font-size:.9em; }
.md :deep(table) { display:block; max-width:100%; overflow-x:auto; border-collapse:collapse; }
.md :deep(:is(th, td)) { border:1px solid var(--line-2); padding:6px 10px; text-align:left; }
.md :deep(img) { max-width:100%; }
.md :deep(hr) { border:none; border-top:1px dashed var(--line-2); margin:22px 0 8px; }
.md :deep(.katex-display) { overflow-x:auto; overflow-y:hidden; }
</style>
