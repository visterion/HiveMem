import type { Attachment } from '../../api/types'

export type AttachmentKind = 'pdf' | 'image' | 'eml' | 'other'

export interface AttachmentTab {
  id: string
  title: string
  url: string
  kind: AttachmentKind
}

export function mimeKind(mime: string): AttachmentKind {
  if (mime === 'application/pdf') return 'pdf'
  if (mime.startsWith('image/')) return 'image'
  if (mime === 'message/rfc822') return 'eml'
  return 'other'
}

export function buildAttachmentTabs(attachments: Attachment[] | undefined): AttachmentTab[] {
  if (!attachments) return []
  return attachments.map(a => ({
    id: a.id,
    title: a.original_filename || 'Original',
    url: `/api/attachments/${a.id}/content`,
    kind: mimeKind(a.mime_type),
  }))
}

/**
 * True for scans and other files whose `content` is extracted text: it must not be read as
 * markdown or LaTeX, because OCR noise contains both.
 */
export function isDocumentCell(cell: { realm?: string | null; attachments?: Attachment[] }): boolean {
  return cell.realm === 'documents'
    || !!cell.attachments?.some(a => ['pdf', 'image'].includes(mimeKind(a.mime_type)))
}

export interface TextPage { page: number | null; text: string }

/** Splits extracted text at the literal `[page=N]` markers that the OCR pipeline writes. */
export function splitPages(content: string): TextPage[] {
  const parts = content.split(/\[page=(\d+)\]/)
  const pages: TextPage[] = []
  if (parts[0].trim()) pages.push({ page: null, text: parts[0].trim() })
  for (let i = 1; i < parts.length; i += 2) pages.push({ page: Number(parts[i]), text: parts[i + 1].trim() })
  return pages
}
