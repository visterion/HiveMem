import { MockApiClient } from './mockClient'
import { HttpApiClient } from './httpClient'
import { authMode } from './authMode'
import type { ApiClient } from './types'

let client: ApiClient | null = null

export function isMockApi(): boolean {
  // Default to the mock under the test runner (Vitest sets MODE=test) so component/
  // store specs never hit the network — a real HttpApiClient would fire a fetch to
  // /api/tools/call (resolved against happy-dom's localhost:3000) and surface as an unhandled
  // ECONNREFUSED rejection, failing `vitest run` despite green assertions.
  return import.meta.env.VITE_USE_MOCK === 'true'
    || import.meta.env.MODE === 'test'
    || localStorage.getItem('hivemem_mock') === 'true'
}

export function useApi(): ApiClient {
  if (client) return client
  if (isMockApi()) {
    // Dev/test-only scenario switch for the ingest queue mock (see MockApiClient's
    // IngestScenario): lets a spec force 'empty' or 'unavailable' without a real backend,
    // exactly like `hivemem_mock` itself forces the mock client on.
    const ingestScenario = localStorage.getItem('hivemem_mock_ingest_scenario')
    client = new MockApiClient({
      ...(ingestScenario === 'empty' || ingestScenario === 'unavailable' ? { ingestScenario } : {}),
      // The invented world of the README film, with a fixed answer time so that every recording is the same.
      ...(localStorage.getItem('hivemem_mock_world') === 'demo'
        ? { latencyMs: [120, 120], loadWorld: () => import('../data/demoWorld').then(m => m.demoWorld()) }
        : {}),
    })
  } else {
    // VITE_HIVEMEM_TOKEN: dev-only escape hatch for console-less devices (phones), and only
    // in legacy mode — in Access mode /api takes no bearer, so a token in the heap is dead
    // weight and an XSS liability. import.meta.env.DEV is statically false in prod builds,
    // so this whole branch is tree-shaken out of production. Always name the single variable:
    // import.meta.env as an object puts every VITE_ value, the token included, into the build.
    const devToken = (import.meta.env.DEV && authMode() === 'legacy')
      ? import.meta.env.VITE_HIVEMEM_TOKEN ?? ''
      : ''
    client = new HttpApiClient({
      endpoint: (import.meta.env.VITE_HIVEMEM_URL ?? '') + '/api/tools/call',
      token: devToken,
    })
  }
  if (typeof window !== 'undefined') {
    ;(window as any).__useMock = (flag: boolean) => {
      localStorage.setItem('hivemem_mock', String(flag))
      location.reload()
    }
  }
  return client
}

export function resetApi() { client = null }
