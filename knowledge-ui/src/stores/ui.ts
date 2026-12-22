import { defineStore } from 'pinia'

export interface ToastAction { label: string; run: () => void }

export const useUiStore = defineStore('ui', {
  state: () => ({
    toastSeq: 0,
    toast: null as null | { id: number; kind: 'info' | 'success' | 'error'; text: string; action?: ToastAction },
    mobileDrawerOpen: false,
  }),
  actions: {
    pushToast(kind: 'info' | 'success' | 'error', text: string, action?: ToastAction) {
      this.toast = { id: ++this.toastSeq, kind, text, action }
    },
    setDrawer(open: boolean) { this.mobileDrawerOpen = open },
    toggleDrawer() { this.mobileDrawerOpen = !this.mobileDrawerOpen },
  }
})
