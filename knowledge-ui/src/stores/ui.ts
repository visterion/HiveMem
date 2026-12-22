import { defineStore } from 'pinia'

export type PanelId = null | 'search' | 'realms' | 'reading' | 'stats' | 'history' | 'settings'
export type SizeMetric = 'cell_count' | 'content_volume' | 'importance' | 'popularity'

export interface ToastAction { label: string; run: () => void }

export const useUiStore = defineStore('ui', {
  state: () => ({
    activePanel: null as PanelId,
    sizeMetric: 'cell_count' as SizeMetric,
    theme: 'dark' as 'dark' | 'light',
    searchQuery: '',
    showLoginDialog: false,
    toast: null as null | { kind: 'info' | 'success' | 'error'; text: string; action?: ToastAction },
    mobileDrawerOpen: false,
  }),
  actions: {
    pushToast(kind: 'info' | 'success' | 'error', text: string, action?: ToastAction) {
      this.toast = { kind, text, action }
    },
    setDrawer(open: boolean) { this.mobileDrawerOpen = open },
    toggleDrawer() { this.mobileDrawerOpen = !this.mobileDrawerOpen },
  }
})
