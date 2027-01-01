import { useEventListener } from '@vueuse/core'
import { useRouter } from 'vue-router'
import { useUiStore } from '../stores/ui'
import { useReaderStore } from '../stores/reader'
import { useCellStore } from '../stores/cell'
import { useHiveGraphStore } from '../stores/hiveGraph'
import { i18n } from '../i18n'

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return !!target.closest('input, textarea, select, [contenteditable="true"], .cm-editor')
}

/** Enter already activates these; a page shortcut must not fire on top of that. */
function isActivatable(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('button, a, summary, [role="button"]')
}

function isInDialog(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return !!target.closest('dialog, [role="dialog"], .v-overlay')
}

export function useKeybindings() {
  const ui = useUiStore(), reader = useReaderStore(), cell = useCellStore()
  const hive = useHiveGraphStore()
  const router = useRouter()
  useEventListener('keydown', (e: KeyboardEvent) => {
    const typing = isTypingTarget(e.target)
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      void router.push({ name: 'search' })
    } else if (e.key === 'Escape') {
      // The reader owns Escape itself via useHistoryClose (which pushed a history
      // sentinel on open and closes on popstate). Handling it here too caused a
      // double history.back() — one from this handler's reader.close(), one from
      // useHistoryClose's own listener — navigating the user out of the route (H9).
      if (reader.open) return
      // Any other visible dialog owns Escape — don't clear background state under it.
      else if (isInDialog(e.target)) return
      // From the inside out: the cell, the lit hits, the page that stands alone.
      else if (cell.currentId || cell.loading) hive.close()
      else if (hive.query) hive.clearSearch()
      else if (ui.stageOnly) ui.stageOnly = false
    } else if (!typing && e.key === 'Enter' && !e.repeat && !isActivatable(e.target) && cell.currentId && !reader.open) {
      reader.openReader(cell.currentId)
    } else if (!typing && e.key === '?') {
      ui.pushToast('info', i18n.global.t('keybindings.hints'))
    }
  })
}
