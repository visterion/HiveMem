import { inject, onScopeDispose } from 'vue'
import { routerKey } from 'vue-router'

/**
 * While isActive() holds, leaving the page asks mayLeave() and closing the tab makes the
 * browser ask. Query-only navigations pass, because ?cell= only mirrors the selection.
 */
export function useLeaveGuard(isActive: () => boolean, mayLeave: () => boolean | Promise<boolean>): void {
  // Optional: components using this are also mounted without a router (unit tests).
  const removeRouteGuard = inject(routerKey, null)?.beforeEach((to, from) =>
    to.path === from.path || !isActive() ? true : mayLeave())

  function onBeforeUnload(e: BeforeUnloadEvent) {
    if (isActive()) e.preventDefault()
  }
  window.addEventListener('beforeunload', onBeforeUnload)

  onScopeDispose(() => {
    window.removeEventListener('beforeunload', onBeforeUnload)
    removeRouteGuard?.()
  })
}
