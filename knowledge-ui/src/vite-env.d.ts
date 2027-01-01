/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  export default component
}

interface Window {
  /** The 3D hive, in development and with sample data only: for the e2e tests. */
  __hive?: import('./graph/hive/scene').HiveScene
}
