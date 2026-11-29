import type { RouteTarget } from '../core/types.ts'

export interface BenchWorkflow {
  id: string
  objective: string
  /** How hard the task is to get right; a model succeeds at or above this quality. */
  difficulty: number
}

export interface BenchModel {
  route: RouteTarget
  /** Simulated latency of one model call. */
  latencyMs: number
  /** Simulated cost of one model call. */
  costUsd: number
  /** Simulated quality of the model's answer, 0–1. */
  quality: number
}

export interface BenchStrategy {
  id: string
  label: string
  /** Which model serves one workflow; undefined means the strategy has no route. */
  routeFor: (workflow: BenchWorkflow) => RouteTarget | null
}

export interface BenchStrategyResult {
  strategyId: string
  label: string
  workflows: number
  calls: number
  successes: number
  successRate: number
  latencyMs: number
  costUsd: number
  /** Cost per successfully completed workflow; undefined when nothing succeeded. */
  costPerSuccess?: number
  unserved: number
}

export interface BenchmarkOptions {
  workflows: BenchWorkflow[]
  models: BenchModel[]
  strategies: BenchStrategy[]
}

function sameRoute(a: RouteTarget, b: RouteTarget): boolean {
  return a.provider === b.provider && a.model === b.model && a.reasoningEffort === b.reasoningEffort
}

/**
 * Compare routing strategies on the same simulated workload. The model of the cost is
 * deliberately simple — this compares decisions, not providers — and every number is
 * derived from the declared model cards, so a run is deterministic and repeatable.
 */
export function runBenchmark(options: BenchmarkOptions): BenchStrategyResult[] {
  return options.strategies.map(strategy => {
    let calls = 0
    let successes = 0
    let latencyMs = 0
    let costUsd = 0
    let unserved = 0
    for (const workflow of options.workflows) {
      const route = strategy.routeFor(workflow)
      const model = route === null ? undefined : options.models.find(entry => sameRoute(entry.route, route))
      if (model === undefined) {
        unserved += 1
        continue
      }
      calls += 1
      latencyMs += model.latencyMs
      costUsd += model.costUsd
      if (model.quality >= workflow.difficulty) successes += 1
    }
    const total = Math.max(1, options.workflows.length)
    return {
      strategyId: strategy.id,
      label: strategy.label,
      workflows: options.workflows.length,
      calls,
      successes,
      successRate: Math.round((successes / total) * 1e4) / 1e4,
      latencyMs,
      costUsd: Math.round(costUsd * 1e6) / 1e6,
      ...(successes === 0 ? {} : { costPerSuccess: Math.round((costUsd / successes) * 1e6) / 1e6 }),
      unserved,
    }
  })
}

/** A strategy that always uses one route. */
export function fixedStrategy(id: string, label: string, route: RouteTarget): BenchStrategy {
  return { id, label, routeFor: () => route }
}

/** A strategy that delegates the decision, exactly as the engine applies a route. */
export function delegatedStrategy(id: string, label: string, routeFor: (workflow: BenchWorkflow) => RouteTarget | null): BenchStrategy {
  return { id, label, routeFor }
}
