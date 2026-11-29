// Compare routing strategies on one workload with declared model cards. Nothing here
// touches a provider: it measures decisions, so a result is deterministic and repeatable.
//
//   node bench/run.mjs
import { classify, delegatedStrategy, fixedStrategy, resolveConfig, resolveModelValue, runBenchmark, routeClassFor } from '../lib/index.js'

const fast = { provider: 'deepseek', model: 'deepseek-flash' }
const strong = { provider: 'deepseek', model: 'deepseek-pro' }
const config = resolveConfig({ models: { fast: 'deepseek/deepseek-flash', reasoning: 'deepseek/deepseek-pro', economy: 'deepseek/deepseek-flash' } })

const models = [
  { route: fast, latencyMs: 350, costUsd: 0.0004, quality: 0.55 },
  { route: strong, latencyMs: 2200, costUsd: 0.004, quality: 0.93 },
]

const workflows = [
  { id: 'hello', objective: 'say hello and summarise the status', difficulty: 0.3 },
  { id: 'open', objective: 'open the settings page', difficulty: 0.4 },
  { id: 'dom', objective: 'find the save button on the page', difficulty: 0.5 },
  { id: 'debug', objective: 'debug why checkout fails', difficulty: 0.9 },
  { id: 'plan', objective: 'plan the migration in three steps', difficulty: 0.85 },
  { id: 'test', objective: 'test checkout and verify the flow', difficulty: 0.8 },
]

const routed = delegatedStrategy('routed', 'AIE routed', workflow => {
  const classification = classify({ text: workflow.objective })
  const routeClass = routeClassFor(classification.category, classification.needs)
  const resolved = resolveModelValue(config.models[routeClass], config.modelAliases)
  return resolved.target ?? null
})

const results = runBenchmark({
  workflows,
  models,
  strategies: [
    fixedStrategy('fast', 'fast only', fast),
    fixedStrategy('strong', 'reasoning only', strong),
    routed,
  ],
})

console.table(results.map(result => ({
  strategy: result.label,
  successRate: result.successRate,
  calls: result.calls,
  latencyMs: result.latencyMs,
  costUsd: result.costUsd,
  costPerSuccess: result.costPerSuccess ?? 'n/a',
})))
