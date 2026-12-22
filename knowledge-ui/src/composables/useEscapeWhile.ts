import { effectScope, onScopeDispose, watch, type EffectScope, type WatchSource } from 'vue'
import { useEscapeLayer } from './useEscapeLayer'

/** Escape layer for something that opens and closes inside a component that stays (menu, drawer, form). */
export function useEscapeWhile(open: WatchSource<boolean>, onEscape: () => void): void {
  let scope: EffectScope | undefined
  watch(open, (isOpen) => {
    scope?.stop()
    scope = undefined
    if (!isOpen) return
    scope = effectScope(true)
    scope.run(() => useEscapeLayer(onEscape))
  }, { immediate: true, flush: 'sync' })
  onScopeDispose(() => scope?.stop())
}
