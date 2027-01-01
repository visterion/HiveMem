import type { SearchMatch } from '../api/types'

// Texts of a cell as the search and the reader show them. (api/cellLabel.ts is the older,
// cut-off label that scans and the graph use.)
interface TextCell {
  id: string
  topic?: string | null
  summary?: string | null
  content?: string | null
  match?: SearchMatch
}

// Links and images; the address may hold one level of brackets.
const LINK = /!?\[([^[\]]*)\]\((?:[^()\s]|\([^()\s]*\))*\)/g

/** Markdown reduced to one line of words, for titles and snippets. */
export function plainText(markdown: string): string {
  return markdown
    // Long runs of the same character first: the patterns below would retry them at every step.
    .replace(/[^\S\n]+/g, ' ')
    .replace(/(?: ?\n)+ ?/g, '\n')
    .replace(/([-*_`])\1{3,}/g, '$1$1$1')
    .replace(/\[page=\d+\]/gi, ' ')
    .replace(LINK, '$1')
    .replace(LINK, '$1') // an image was the text of a link
    .replace(/\|? ?:?-{3,}:? ?(?=\||$)/gm, ' ') // table rules
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, '') // headings, quotes, list marks
    .replace(/^\s*(?:-{3,}|\*{3,}|`{3,}.*)\s*$/gm, ' ') // rules and code fences
    .replace(/`+/g, '')
    .replace(/\*\*(?=\S)(.+?)\*\*/g, '$1') // not __x__: here that is a name in code
    .replace(/ {2,}/g, ' ')
    .replace(/\|(?: ?\|)+/g, '|')
    .replace(/^ ?\| ?| ?\| ?$/gm, '') // outer table bars
    .replace(/ ?\| ?/g, ' · ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Most topics are slugs ("backup-plan"): show words, but keep versions and dates whole. */
function readableTopic(topic: string): string {
  if (!/^[\p{Ll}\d._-]+$/u.test(topic)) return topic
  const words = topic.replace(/_/g, ' ').replace(/(?<!\d)-|-(?!\d)/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The full title; shortening is left to CSS. */
export function cellTitle(c: TextCell): string {
  const topic = c.topic?.trim()
  if (topic) return readableTopic(topic)
  const summary = c.summary?.trim()
  if (summary) return plainText(summary)
  const text = plainText((c.content ?? '').slice(0, 400))
  return text ? text.slice(0, 160) : `#${c.id.slice(0, 8)}`
}

function queryWords(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/\s+/).filter(w => w.length > 1))]
}

function firstHit(text: string, words: string[]): number {
  const lower = text.toLowerCase()
  return Math.min(...words.map(w => lower.indexOf(w)).filter(i => i >= 0), Infinity)
}

/** What the row says below its title: the matched passage, or the summary; '' if that is the title. */
export function rowSnippet(c: TextCell, query: string): string {
  if (c.match?.excerpt) return plainText(c.match.excerpt)
  const summary = plainText(c.summary ?? '')
  const words = queryWords(query)
  if (words.length && firstHit(summary, words) === Infinity && c.content) {
    const text = plainText(c.content)
    const at = firstHit(text, words)
    if (at !== Infinity) {
      const from = at > 60 ? text.indexOf(' ', at - 60) + 1 : 0
      return (from ? '…' : '') + text.slice(from, from + 240)
    }
  }
  return summary === cellTitle(c) ? '' : summary
}

/** The gradient fill of a title would turn an emoji into a flat silhouette. */
export const hasEmoji = (text: string): boolean => /\p{Extended_Pictographic}/u.test(text)

export interface TextPart { text: string; hit: boolean }

/** Splits a text at the words of the query so the template can mark them. */
export function highlight(text: string, query: string): TextPart[] {
  const words = queryWords(query).sort((a, b) => b.length - a.length)
  if (!words.length) return [{ text, hit: false }]
  const pattern = words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  return text.split(new RegExp(`(${pattern})`, 'giu'))
    .map((part, i) => ({ text: part, hit: i % 2 === 1 }))
    .filter(p => p.text)
}

/** The day of a timestamp in the given language; null when there is none. */
export function formatDay(value: string | null | undefined, locale: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '')
  if (!m) return null
  return new Intl.DateTimeFormat(locale, locale.startsWith('de')
    ? { day: '2-digit', month: '2-digit', year: 'numeric' } : { dateStyle: 'medium' })
    .format(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
}
