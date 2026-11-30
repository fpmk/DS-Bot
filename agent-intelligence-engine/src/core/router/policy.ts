import type { AieConfig } from '../config.ts'
import { resolveModelValue } from '../config.ts'
import type { MetricsStore } from '../metrics.ts'
import type { CandidateScore, OperationNeeds, RouteClass, RouteTarget } from '../types.ts'
import type { CapabilityIndex } from './capabilities.ts'
import type { RateTable } from './cost.ts'

export interface PolicyDeps {
  config: AieConfig
  capabilities: CapabilityIndex
  metrics: MetricsStore
  rates: RateTable
  /** Routes derived from the host catalog, used when the config names none. */
  derived?: () => Partial<Record<RouteClass, RouteTarget>>
  breakerOpen?: (route: RouteTarget) => boolean
}

export interface CandidateSet {
  candidates: CandidateScore[]
  notes: string[]
}

// Classes are tried in this order when the preferred class has no usable route.
const FALLBACK_ORDER: RouteClass[] = ['fast', 'default', 'reasoning', 'decision', 'economy', 'vision']
// A fallback class must score strictly worse than the preferred one; the numbers are
// relative, not measured quality.
const CLASS_BASE: Record<RouteClass, number> = { fast: 1, default: 0.9, reasoning: 0.85, decision: 0.85, economy: 0.8, vision: 0.8 }

function routeKey(route: RouteTarget): string {
  return `${route.provider}/${route.model}${route.reasoningEffort === undefined ? '' : `:${route.reasoningEffort}`}`
}

function normalize(values: Map<string, number>): Map<string, number> {
  const numbers = [...values.values()]
  const min = Math.min(...numbers)
  const max = Math.max(...numbers)
  const result = new Map<string, number>()
  for (const [key, value] of values) result.set(key, max > min ? (value - min) / (max - min) : 0.5)
  return result
}

/**
 * Build the scored candidate list for one route class. Preference order, capability
 * filters and observed outcomes decide the order; the reason for every rejection is
 * kept so a decision can be explained instead of guessed.
 */
export class RoutingPolicy {
  private readonly deps: PolicyDeps

  constructor(deps: PolicyDeps) {
    this.deps = deps
  }

  candidates(routeClass: RouteClass, needs: OperationNeeds, exclude: RouteTarget[] = []): CandidateSet {
    const { config, capabilities, metrics, rates, breakerOpen } = this.deps
    const derived = this.deps.derived?.() ?? {}
    const notes: string[] = []
    const rejected: CandidateScore[] = []
    const seen = new Set<string>()
    const excluded = new Set(exclude.map(routeKey))
    const usable: Array<{ route: RouteTarget; routeClass: RouteClass; costPerMillion?: number; latencyMs?: number; successRate: number }> = []
    const chain = [routeClass, ...FALLBACK_ORDER.filter(entry => entry !== routeClass)]

    for (const candidateClass of chain) {
      const configured = config.models[candidateClass]
      const resolved = configured === undefined
        ? { target: derived[candidateClass], reason: 'derived from the host model catalog' }
        : resolveModelValue(configured, config.modelAliases)
      if (resolved.target === undefined) {
        notes.push(`${candidateClass}: ${resolved.reason ?? 'no route'}`)
        continue
      }
      const route = resolved.target
      const key = routeKey(route)
      if (seen.has(key)) continue
      seen.add(key)
      if (excluded.has(key)) {
        rejected.push({ route, score: 0, reasons: [], rejected: 'excluded after a failed attempt' })
        continue
      }
      if (breakerOpen?.(route) === true) {
        rejected.push({ route, score: 0, reasons: [], rejected: 'circuit breaker is open after repeated failures' })
        continue
      }
      const support = capabilities.supports(route.provider, route.model, needs)
      if (!support.ok) {
        rejected.push({ route, score: 0, reasons: [], rejected: support.reason ?? 'missing capability' })
        continue
      }
      const stats = metrics.statsFor(route)
      const card = rates.find(route.provider, route.model)
      usable.push({
        route,
        routeClass: candidateClass,
        ...(card === undefined ? {} : { costPerMillion: card.outputPerMillion + card.inputPerMillion }),
        ...(stats.p50LatencyMs === undefined ? {} : { latencyMs: stats.p50LatencyMs }),
        successRate: stats.successRate,
      })
    }

    // Costs and latencies are relative to the candidates considered, so a cheaper route
    // wins even when no absolute budget is known.
    const costs = normalize(new Map(usable.flatMap(entry => (entry.costPerMillion === undefined ? [] : [[routeKey(entry.route), entry.costPerMillion] as [string, number]]))))
    const latencies = normalize(new Map(usable.flatMap(entry => (entry.latencyMs === undefined ? [] : [[routeKey(entry.route), entry.latencyMs] as [string, number]]))))
    const weights = config.routing.weights

    const scored = usable.map(entry => {
      const key = routeKey(entry.route)
      const classPart = entry.routeClass === routeClass ? 1 : (CLASS_BASE[entry.routeClass] ?? 0.5) * 0.5
      const successPart = weights.success * (entry.successRate - 0.5)
      const costPart = weights.cost * (0.5 - (costs.get(key) ?? 0.5))
      const latencyPart = weights.latency * (0.5 - (latencies.get(key) ?? 0.5))
      const score = Math.round((classPart + successPart + costPart + latencyPart) * 10_000) / 10_000
      const reasons = [
        entry.routeClass === routeClass ? `preferred class ${routeClass}` : `fallback class ${entry.routeClass}`,
        `success rate ${(entry.successRate * 100).toFixed(0)}%`,
        entry.costPerMillion === undefined ? 'price unknown' : `price index ${(costs.get(key) ?? 0.5).toFixed(2)}`,
        entry.latencyMs === undefined ? 'latency unknown' : `latency index ${(latencies.get(key) ?? 0.5).toFixed(2)}`,
      ]
      return { route: entry.route, score, reasons } satisfies CandidateScore
    })

    scored.sort((a, b) => b.score - a.score || routeKey(a.route).localeCompare(routeKey(b.route)))
    return { candidates: [...scored, ...rejected], notes }
  }
}
