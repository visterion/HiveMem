import { computed, type ComputedRef } from 'vue'
import { useCellStore } from '../stores/cell'
import { useLayout } from './useLayout'

/** Whether the search filters stand as a column beside the results. An opened cell takes their place. */
export function useFiltersDocked(): ComputedRef<boolean> {
  const { isMobile } = useLayout()
  const cellStore = useCellStore()
  return computed(() => !isMobile.value && !cellStore.currentId)
}
