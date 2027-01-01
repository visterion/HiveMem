import { computed, reactive, ref } from 'vue'
import { useCellStore } from '../stores/cell'
import { useHiveGraphStore } from '../stores/hiveGraph'

/** The cells visited since the last overview, to walk back and forward through them. */
export function useGraphTrail() {
  const cell = useCellStore()
  const hive = useHiveGraphStore()
  const ids = ref<string[]>([])
  const at = ref(-1)
  /** Place of the cell that was last on screen: where a step that fails returns to. */
  let shown = -1

  function visit(id: string) {
    if (ids.value[at.value] !== id) {
      // As in a browser: a new cell drops what lay ahead.
      ids.value = [...ids.value.slice(0, shown + 1), id]
      at.value = ids.value.length - 1
    }
    shown = at.value
  }
  async function go(step: number) {
    const next = at.value + step
    const id = ids.value[next]
    if (!id) return
    at.value = next
    const opened = await hive.open(id)
    // Overtaken by another step or tap, `at` has moved on; otherwise the cell could not be loaded.
    if (!opened && at.value === next && cell.currentId !== id) at.value = shown
  }
  function reset() {
    ids.value = []
    at.value = shown = -1
  }

  return reactive({
    canBack: computed(() => at.value > 0),
    canForward: computed(() => at.value < ids.value.length - 1),
    back: () => go(-1),
    forward: () => go(1),
    visit,
    reset,
  })
}

export type GraphTrail = ReturnType<typeof useGraphTrail>
