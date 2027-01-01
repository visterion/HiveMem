import { defineStore } from 'pinia'

export type Theme = 'dark' | 'light'
export type Density = 'compact' | 'regular' | 'comfy'
export type Hive = 'subtil' | 'spürbar' | 'stark'
export type GraphView = '3d' | '2d'

const STORAGE_KEY = 'hivemem_prefs'

interface PrefsState { theme: Theme; density: Density; hive: Hive; graphView: GraphView }

const DEFAULTS: PrefsState = { theme: 'dark', density: 'regular', hive: 'spürbar', graphView: '3d' }

function load(): PrefsState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULTS }
    // Older installations also stored an accent; only the known preferences are taken over.
    const { theme, density, hive, graphView } = { ...DEFAULTS, ...JSON.parse(raw) }
    return { theme, density, hive, graphView: graphView === '2d' ? '2d' : DEFAULTS.graphView }
  } catch { return { ...DEFAULTS } }
}

export const usePrefsStore = defineStore('prefs', {
  state: (): PrefsState => ({ ...DEFAULTS }),
  actions: {
    init() {
      Object.assign(this, load())
      this.apply()
    },
    apply() {
      const root = document.documentElement
      root.setAttribute('data-theme', this.theme)
      root.setAttribute('data-density', this.density)
      root.setAttribute('data-hive', this.hive)
    },
    persist() {
      const { theme, density, hive, graphView } = this
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme, density, hive, graphView }))
    },
    setTheme(v: Theme) { this.theme = v; this.apply(); this.persist() },
    setDensity(v: Density) { this.density = v; this.apply(); this.persist() },
    setHive(v: Hive) { this.hive = v; this.apply(); this.persist() },
    setGraphView(v: GraphView) { this.graphView = v; this.persist() },
  },
})
