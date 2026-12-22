import { onScopeDispose } from 'vue'

type Layer = { onEscape: () => void }
const layers: Layer[] = []

// On document, so it runs before the window listeners (keybindings.ts, useHistoryClose.ts)
// and can keep the key from them: Escape closes only the top layer.
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  e.stopPropagation()
  // Already used further inside (e.g. the editor's search bar), or it ends an IME input.
  if (e.defaultPrevented || e.isComposing) return
  e.preventDefault()
  layers.at(-1)?.onEscape()
}

/** While the calling component lives, Escape goes to it, unless a newer layer is open. */
export function useEscapeLayer(onEscape: () => void): void {
  const layer: Layer = { onEscape }
  if (!layers.length) document.addEventListener('keydown', onKeydown)
  layers.push(layer)
  onScopeDispose(() => {
    layers.splice(layers.indexOf(layer), 1)
    if (!layers.length) document.removeEventListener('keydown', onKeydown)
  })
}
