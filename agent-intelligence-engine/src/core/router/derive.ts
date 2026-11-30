import type { RouteClass, RouteTarget } from '../types.ts'
import type { CapabilityIndex, ModelInfo } from './capabilities.ts'

export type DerivedRoutes = Partial<Record<RouteClass, RouteTarget>>

function target(info: ModelInfo): RouteTarget {
  return { provider: info.provider, model: info.model }
}

/**
 * Derive a usable route per class from the models the host actually serves, so the
 * engine works without a hand-written model map. Only capabilities the adapter
 * advertises are used; nothing about availability or price is assumed.
 */
export function deriveRoutes(index: CapabilityIndex): DerivedRoutes {
  const models = index.all()
  if (models.length === 0) return {}
  const withVision = models.filter(model => model.inputModalities?.includes('image') === true)
  const withReasoning = models.filter(model => (model.reasoningEfforts?.length ?? 0) > 0)
  const textOnly = models.filter(model => model.inputModalities?.includes('image') !== true)
  const plain = textOnly.filter(model => (model.reasoningEfforts?.length ?? 0) === 0)
  const largest = [...models].sort((a, b) => (b.contextWindow ?? 0) - (a.contextWindow ?? 0))

  const fast = plain[0] ?? textOnly[0] ?? models[0]
  const reasoning = withReasoning[0] ?? largest[0]
  // A vision route may honestly be absent; then vision operations fall back to the
  // reasoning route and the decision says image input is unverified.
  const derived: DerivedRoutes = {}
  if (fast !== undefined) {
    derived.fast = target(fast)
    derived.economy = target(fast)
    derived.default = target(fast)
  }
  if (reasoning !== undefined) {
    derived.reasoning = target(reasoning)
    // Deciding is instruction following, so the same model serves it until one is chosen.
    derived.decision = target(reasoning)
  }
  if (withVision[0] !== undefined) derived.vision = target(withVision[0])
  return derived
}
