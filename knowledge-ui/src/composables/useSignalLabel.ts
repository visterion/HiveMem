import { useI18n } from 'vue-i18n'

/** Name of a cell type (the backend's signal) in the language of the app. */
export function useSignalLabel(): (signal: string | null | undefined) => string {
  const { t, te } = useI18n()
  return signal => !signal ? '—' : te(`knowledge.signals.${signal}`) ? t(`knowledge.signals.${signal}`) : signal
}
