import { isMockApi, useApi } from './useApi'
import { authMode } from './authMode'
import { triggerReauth } from './reauth'
import type { GraphCell, GraphData } from './types'

// The server takes at most 100; 50 keep the address short enough for every proxy on the way.
const MAX_IDS = 50

async function get<T>(url: string): Promise<T> {
  // An expired session and a 401 are treated as in httpClient.ts; the reasons are given there.
  const res = await fetch(url, { credentials: 'same-origin', redirect: 'manual' })
  if (res.type === 'opaqueredirect' || (res.status === 401 && authMode() === 'legacy')) {
    triggerReauth(authMode())
    throw new Error('re-authenticating')
  }
  if (!res.ok) throw new Error(`Graph request failed: ${res.status}`)
  return await res.json() as T
}

// The mock backend has no REST paths; it answers under these two tool names.
export function fetchGraph(): Promise<GraphData> {
  return isMockApi() ? useApi().call<GraphData>('gui_graph') : get<GraphData>('/api/gui/graph')
}

export async function fetchGraphCells(ids: string[]): Promise<GraphCell[]> {
  const unique = [...new Set(ids)]
  const batches: string[][] = []
  for (let i = 0; i < unique.length; i += MAX_IDS) batches.push(unique.slice(i, i + MAX_IDS))
  const answers = await Promise.all(batches.map(batch => isMockApi()
    ? useApi().call<{ cells: GraphCell[] }>('gui_graph_cells', { ids: batch })
    : get<{ cells: GraphCell[] }>(`/api/gui/graph/cells?ids=${batch.map(encodeURIComponent).join(',')}`)))
  return answers.flatMap(a => a.cells)
}
