import { useMediaQuery } from '@vueuse/core'
import type { Ref } from 'vue'

/**
 * Room for the list and the details beside an opened cell. Below that the cell has the stage
 * for itself and shows its details under the text.
 */
export const useWideStage = (): Ref<boolean> => useMediaQuery('(min-width: 1280px)')
