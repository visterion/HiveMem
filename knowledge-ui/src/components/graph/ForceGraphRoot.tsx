import { createElement, type ReactElement, type MutableRefObject } from 'react'
import ForceGraph2D, {
  type ForceGraphProps,
  type ForceGraphMethods,
  type LinkObject as ForceGraphLinkObject,
  type NodeObject as ForceGraphNodeObject
} from 'react-force-graph-2d'
import type { GraphLink, GraphNode } from '../../graph/types'
import { neighborIds, idOf } from '../../graph/clusterForce'
import { labelBudget, placeLabels, realmCentroids, shorten, type LabelCandidate } from '../../graph/labels'
import { NO_REALM } from '../../composables/realmMeta'

type ForceGraphNode = ForceGraphNodeObject<GraphNode>
type ForceGraphLink = ForceGraphLinkObject<GraphNode, GraphLink>
type ForceGraphComponent = (
  props: ForceGraphProps<GraphNode, GraphLink> & {
    ref?: MutableRefObject<ForceGraphMethods<GraphNode, GraphLink> | undefined>
  }
) => ReactElement

const ForceGraph2DComponent = ForceGraph2D as unknown as ForceGraphComponent

/** Canvas cannot read CSS custom properties: the bridge resolves them for the active theme. */
export interface GraphColors {
  text: string
  muted: string
  background: string
  /** Resolved when drawing: colour in the graph data would mean new data, and a new layout, per theme. */
  realm: (name: string | null) => string
}

const DIM = 0.15
const NODE_PX = 12
const REALM_PX = 15
const FONT = '"IBM Plex Sans", system-ui, sans-serif'
// Radius in screen pixels that reacts to a finger or pointer, however small the dot is drawn.
const HIT_PX = 9
const DIM_LINK = 'rgba(128,140,150,0.10)'

interface Label extends LabelCandidate { gx: number; gy: number; realm: boolean }

export function ForceGraphRoot(props: {
  graph: { nodes: GraphNode[]; links: GraphLink[] }
  width: number
  height: number
  focusedId: string | null
  hoveredId: string | null
  colors: GraphColors
  noRealmLabel: string
  onNodeHover: (id: string | null) => void
  onNodeClick: (id: string) => void
  onBackgroundClick?: () => void
  onSettled?: () => void
  forceGraphRef?: MutableRefObject<ForceGraphMethods<GraphNode, GraphLink> | undefined>
}) {
  const activeId = props.focusedId ?? props.hoveredId
  const hasActive = activeId != null
  const highlightIds = neighborIds(activeId, props.graph.links)
  // The node in question first, then its neighbours, then by number of links.
  const rank = (n: GraphNode) => (n.id === activeId ? 2e6 : highlightIds.has(n.id) ? 1e6 : 0) + n.val
  const byImportance = [...props.graph.nodes].sort((a, b) => rank(b) - rank(a))

  function radiusOf(node: ForceGraphNode): number {
    return (node.val ?? 1) + (node.id === props.focusedId ? 4 : node.id === props.hoveredId ? 2 : 0)
  }

  // All labels are laid out together once per frame, above every node: only then can the
  // important ones claim their place and the others stand back.
  function drawLabels(ctx: CanvasRenderingContext2D, globalScale: number) {
    const origin = props.forceGraphRef?.current?.graph2ScreenCoords?.(0, 0)
      ?? { x: props.width / 2, y: props.height / 2 }
    const candidate = (text: string, gx: number, gy: number, offset: number, realm: boolean): Label => {
      const size = realm ? REALM_PX : NODE_PX
      ctx.font = fontOf(realm, 1)
      return {
        text, gx, gy, realm, centred: realm,
        x: origin.x + gx * globalScale, y: origin.y + gy * globalScale + offset,
        // The canvas is scaled, text metrics are not: at font scale 1 they are screen pixels.
        width: ctx.measureText(text).width, height: size * 1.3,
      }
    }
    const realms = realmCentroids(props.graph.nodes, NO_REALM)
      .map(r => candidate(r.realm === NO_REALM ? props.noRealmLabel : shorten(r.realm), r.x, r.y, 0, true))
    const nodes: Label[] = []
    const pool = labelBudget(globalScale)
    for (const n of byImportance as ForceGraphNode[]) {
      if (nodes.length >= pool * 2) break
      if (n.x === undefined || n.y === undefined || !n.label) continue
      if (hasActive && !highlightIds.has(String(n.id))) break
      const x = origin.x + n.x * globalScale
      const y = origin.y + n.y * globalScale
      if (x < 0 || x > props.width || y < 0 || y > props.height) continue
      nodes.push(candidate(shorten(n.label), n.x, n.y, radiusOf(n) * globalScale + 3, false))
    }
    // With a selection its surroundings matter most; otherwise the realms are the map.
    const placed = placeLabels(hasActive ? [...nodes, ...realms] : [...realms, ...nodes], props, realms.length + pool)

    ctx.save()
    ctx.textAlign = 'center'
    ctx.lineJoin = 'round'
    for (const l of placed) {
      ctx.globalAlpha = l.realm && hasActive ? 0.55 : 1
      ctx.font = fontOf(l.realm, globalScale)
      ctx.textBaseline = l.centred ? 'middle' : 'top'
      const x = (l.x - origin.x) / globalScale
      const y = (l.y - origin.y) / globalScale
      // An outline in the page colour keeps the text readable on dots and lines.
      ctx.strokeStyle = props.colors.background
      ctx.lineWidth = 4 / globalScale
      ctx.strokeText(l.text, x, y)
      ctx.fillStyle = l.realm ? props.colors.text : props.colors.muted
      ctx.fillText(l.text, x, y)
    }
    ctx.restore()
  }

  return createElement(ForceGraph2DComponent, {
    ref: props.forceGraphRef,
    // Pass the caller-owned object through untouched: its identity changes only
    // when the actual node/link data changes, which is what keeps react-kapsule
    // from reheating the d3 simulation on hover/focus/resize renders.
    graphData: props.graph,
    width: props.width,
    height: props.height,
    // No tooltip: a hovered node gets its label on the canvas, and the library would put the
    // title into the page as HTML.
    nodeLabel: () => '',
    nodeColor: (node: ForceGraphNode) => props.colors.realm(node.realm ?? null),
    nodePointerAreaPaint: (node: ForceGraphNode, color: string, ctx: CanvasRenderingContext2D, globalScale: number) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(node.x ?? 0, node.y ?? 0, Math.max(radiusOf(node), HIT_PX / globalScale), 0, 2 * Math.PI)
      ctx.fill()
    },
    nodeCanvasObject: (node: ForceGraphNode, ctx: CanvasRenderingContext2D) => {
      const id = typeof node.id === 'string' ? node.id : String(node.id)
      const lit = id === props.focusedId || id === props.hoveredId || highlightIds.has(id)
      const radius = radiusOf(node)
      const color = props.colors.realm(node.realm ?? null)
      ctx.save()
      ctx.globalAlpha = hasActive && !highlightIds.has(id) ? DIM : 1
      // shadowBlur is the most expensive Canvas2D op — reserve the glow for nodes
      // the user is actually looking at instead of paying it for every node per frame.
      if (lit) {
        ctx.shadowColor = color
        ctx.shadowBlur = radius * 1.6
      }
      ctx.beginPath()
      ctx.arc(node.x ?? 0, node.y ?? 0, radius, 0, 2 * Math.PI)
      ctx.fillStyle = color
      ctx.fill()
      ctx.restore()
    },
    onRenderFramePost: drawLabels,
    onEngineStop: props.onSettled,
    linkColor: (link: ForceGraphLink) => {
      if (!hasActive) return `${link.color}99`
      const incident = idOf(link.source) === activeId || idOf(link.target) === activeId
      return incident ? link.color : DIM_LINK
    },
    linkWidth: (link: ForceGraphLink) => {
      if (!hasActive) return 1
      return idOf(link.source) === activeId || idOf(link.target) === activeId ? 2 : 1
    },
    onNodeHover: (node: ForceGraphNode | null) =>
      props.onNodeHover(typeof node?.id === 'string' ? node.id : null),
    onNodeClick: (node: ForceGraphNode) => {
      if (typeof node.id === 'string') props.onNodeClick(node.id)
    },
    onBackgroundClick: () => props.onBackgroundClick?.()
  })
}

function fontOf(realm: boolean, globalScale: number): string {
  return `${realm ? 600 : 500} ${(realm ? REALM_PX : NODE_PX) / globalScale}px ${FONT}`
}
