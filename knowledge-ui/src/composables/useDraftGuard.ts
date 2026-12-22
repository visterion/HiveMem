import { inject, onScopeDispose, ref, type Ref } from 'vue'
import { routerKey } from 'vue-router'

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
 * are covered here. Query-only navigations pass, because ?cell= only mirrors the selection.
 */
export function useDraftGuard(isDirty: () => boolean): DraftGuard {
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

  // Optional: components using this are also mounted without a router (unit tests).
  const removeRouteGuard = inject(routerKey, null)?.beforeEach((to, from) =>
    to.path === from.path ? true : confirmDiscard())

  function onBeforeUnload(e: BeforeUnloadEvent) {
    if (isDirty()) e.preventDefault()
  }
  window.addEventListener('beforeunload', onBeforeUnload)

  onScopeDispose(() => {
    window.removeEventListener('beforeunload', onBeforeUnload)
    removeRouteGuard?.()
    answer(true) // saved while the question was open: nothing left to protect
  })

  return { asking, confirmDiscard, answer }
}
