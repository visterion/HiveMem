import { onScopeDispose, ref, type Ref } from 'vue'
import { useLeaveGuard } from './useLeaveGuard'

export interface DraftGuard {
  /** True while the user is being asked; render DiscardDraftDialog on it. */
  asking: Readonly<Ref<boolean>>
  /** Call before any exit. Resolves true at once without a draft, otherwise with the user's answer. */
  confirmDiscard: () => Promise<boolean>
  /** The user's answer: true drops the draft, false keeps it. */
  answer: (discard: boolean) => void
}

/**
 * Protects unsaved text. The host calls confirmDiscard() before its own exits (close button,
 * Escape, backdrop, opening another cell); leaving the page (route path) and closing the tab
 * are covered here (useLeaveGuard). While hostDecides() holds, leaving the page is left to the host.
 */
export function useDraftGuard(isDirty: () => boolean, hostDecides: () => boolean = () => false): DraftGuard {
  const asking = ref(false)
  let pending: ((discard: boolean) => void) | null = null

  function answer(discard: boolean) {
    const resolve = pending
    pending = null
    asking.value = false
    resolve?.(discard)
  }

  function confirmDiscard(): Promise<boolean> {
    if (!isDirty()) return Promise.resolve(true)
    answer(false) // a newer exit replaces the one still waiting
    asking.value = true
    return new Promise((resolve) => { pending = resolve })
  }

  useLeaveGuard(isDirty, () => hostDecides() || confirmDiscard())
  onScopeDispose(() => answer(true)) // saved while the question was open: nothing left to protect

  return { asking, confirmDiscard, answer }
}
