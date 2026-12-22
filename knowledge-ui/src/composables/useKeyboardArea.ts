import { onScopeDispose, ref, type InjectionKey, type Ref } from 'vue'

export interface VisibleArea {
  top: number
  height: number
  /** Pixels hidden at the bottom of the window. */
  covered: number
}
export type KeyboardArea = Readonly<Ref<VisibleArea | null>>

/** Provided by a container that already ends above the keyboard. */
export const keyboardHandledKey: InjectionKey<boolean> = Symbol('keyboardHandled')

/**
 * The part of the window left visible while the on-screen keyboard is open, null otherwise.
 * iOS lays the keyboard over fixed and sticky elements instead of shrinking the page.
 */
export function useKeyboardArea(): KeyboardArea {
  const area = ref<VisibleArea | null>(null)
  const vv = window.visualViewport
  function update() {
    // Less than 80px is a browser bar; a changed scale is a pinch zoom.
    area.value = vv && Math.abs(vv.scale - 1) < 0.01 && vv.height < window.innerHeight - 80
      ? { top: vv.offsetTop, height: vv.height, covered: Math.max(0, window.innerHeight - vv.offsetTop - vv.height) }
      : null
  }
  update()
  vv?.addEventListener('resize', update)
  vv?.addEventListener('scroll', update)
  onScopeDispose(() => {
    vv?.removeEventListener('resize', update)
    vv?.removeEventListener('scroll', update)
  })
  return area
}
