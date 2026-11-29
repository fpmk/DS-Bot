import type { AieConfig } from '../config.ts'
import type { MetricsStore } from '../metrics.ts'
import type {
  AttemptRecord,
  Operation,
  RouteClass,
  RouteDecision,
  RouteTarget,
} from '../types.ts'
import { classify, routeClassFor } from './classifier.ts'
import type { CapabilityIndex } from './capabilities.ts'
import type { RateTable } from './cost.ts'
import { RoutingPolicy } from './policy.ts'

export interface RouterDeps {
  config: AieConfig
  capabilities: CapabilityIndex
  metrics: MetricsStore
  rates: RateTable
  derived?: () => Partial<Record<RouteClass, RouteTarget>>
  now?: () => number
}

export interface RouteOptions {
  routeClass?: RouteClass
  exclude?: RouteTarget[]
  escalations?: number
}

interface Breaker {
  failures: number
  openUntil: number
}

const STRONGER: Partial<Record<RouteClass, RouteClass>> = {
  economy: 'fast',
  fast: 'reasoning',
  default: 'reasoning',
  vision: 'reasoning',
}

function routeKey(route: RouteTarget): string {
  return `${route.provider}/${route.model}${route.reasoningEffort === undefined ? '' : `:${route.reasoningEffort}`}`
}

/**
 * Selects the model route for one operation. It is pure with respect to the host: it
 * returns a decision and never changes a session itself; applying a decision is the
 * caller's job, at a step boundary the host allows.
 */
export class ModelRouter {
  private readonly deps: RouterDeps
  private readonly policy: RoutingPolicy
  private readonly breakers = new Map<string, Breaker>()

  constructor(deps: RouterDeps) {
    this.deps = deps
    this.policy = new RoutingPolicy({
      config: deps.config,
      capabilities: deps.capabilities,
      metrics: deps.metrics,
      rates: deps.rates,
      ...(deps.derived === undefined ? {} : { derived: deps.derived }),
      breakerOpen: route => this.breakerOpen(route),
    })
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  breakerOpen(route: RouteTarget): boolean {
    const breaker = this.breakers.get(routeKey(route))
    if (breaker === undefined) return false
    return breaker.openUntil > this.now()
  }

  openBreakers(): Array<{ route: string; failures: number; openUntil: string }> {
    return [...this.breakers.entries()]
      .filter(([, breaker]) => breaker.openUntil > this.now())
      .map(([key, breaker]) => ({ route: key, failures: breaker.failures, openUntil: new Date(breaker.openUntil).toISOString() }))
  }

  route(operation: Operation, options: RouteOptions = {}): RouteDecision {
    const classification = classify(operation)
    const routeClass = options.routeClass ?? operation.routeClass ?? routeClassFor(classification.category, classification.needs)
    const { candidates, notes } = this.policy.candidates(routeClass, classification.needs, options.exclude ?? [])
    const chosen = candidates.find(candidate => candidate.rejected === undefined)
    this.deps.metrics.recordDecision()

    if (chosen === undefined) {
      const reasons = candidates.length === 0
        ? notes.join('; ')
        : candidates.map(candidate => candidate.rejected ?? 'rejected').join('; ')
      return {
        decidedAt: new Date(this.now()).toISOString(),
        ...(operation.taskId === undefined ? {} : { taskId: operation.taskId }),
        ...(operation.agentId === undefined ? {} : { agentId: operation.agentId }),
        category: classification.category,
        routeClass,
        route: null,
        confidence: 0,
        reason: `no route for ${routeClass}: ${reasons === '' ? 'no model configured' : reasons}`,
        signals: classification.signals,
        candidates,
        escalations: options.escalations ?? 0,
      }
    }

    return {
      decidedAt: new Date(this.now()).toISOString(),
      ...(operation.taskId === undefined ? {} : { taskId: operation.taskId }),
      ...(operation.agentId === undefined ? {} : { agentId: operation.agentId }),
      category: classification.category,
      routeClass,
      route: chosen.route,
      confidence: classification.confidence,
      reason: `${routeClass} route ${chosen.route.provider}/${chosen.route.model} (score ${chosen.score.toFixed(2)}): ${chosen.reasons.join(', ')}`,
      signals: classification.signals,
      candidates,
      escalations: options.escalations ?? 0,
    }
  }

  /**
   * Build the next decision after a failed attempt. Returns null when the ladder is
   * exhausted, so a caller can stop instead of spending more money on the same class.
   */
  escalate(operation: Operation, decision: RouteDecision, failureCode?: string): RouteDecision | null {
    const max = this.deps.config.routing.maxEscalationsPerTask
    if (decision.escalations >= max) return null
    const stronger = STRONGER[decision.routeClass]
    if (stronger === undefined) return null
    const exclude = decision.route === null ? [] : [decision.route]
    const next = this.route(operation, { routeClass: stronger, exclude, escalations: decision.escalations + 1 })
    if (next.route === null) return null
    if (failureCode !== undefined) next.reason = `${next.reason}; escalated after ${failureCode}`
    return next
  }

  recordAttempt(attempt: AttemptRecord): void {
    this.deps.metrics.recordAttempt(attempt)
    const key = routeKey(attempt.route)
    if (attempt.ok) {
      this.breakers.delete(key)
      return
    }
    const { breakerFailureThreshold, breakerCooldownMs } = this.deps.config.routing
    const previous = this.breakers.get(key)
    const failures = (previous?.failures ?? 0) + 1
    const openUntil = failures >= breakerFailureThreshold ? this.now() + breakerCooldownMs : (previous?.openUntil ?? 0)
    this.breakers.set(key, { failures, openUntil })
  }
}
