import type { AieConfig } from '../core/config.ts'
import type { RouteClass, RouteTarget } from '../core/types.ts'
import type { AttemptRecord, EngineHealth, MetricsSummary } from '../core/types.ts'

export interface DashboardInput {
  mode: AieConfig['mode']
  health: EngineHealth
  models: AieConfig['models']
  derived: Partial<Record<RouteClass, RouteTarget>>
  /** Distinct `provider/model` routes the configuration names, discovery or not. */
  routesConfigured?: RouteTarget[]
  breakers: unknown[]
  metrics: MetricsSummary
  recent: AttemptRecord[]
}

const ROUTE_ROWS: Array<{ label: string; routeClass: RouteClass }> = [
  { label: 'Fast', routeClass: 'fast' },
  { label: 'Economy', routeClass: 'economy' },
  { label: 'Reasoning', routeClass: 'reasoning' },
  { label: 'Vision', routeClass: 'vision' },
  { label: 'Decision', routeClass: 'decision' },
]

function routeText(value: unknown): string {
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  const target = value as { provider?: unknown; model?: unknown; reasoningEffort?: unknown } | null | undefined
  if (typeof target?.provider !== 'string' || typeof target.model !== 'string') return ''
  // The effort is part of the route, not a detail: "neon @ max" and "neon" behave differently.
  return typeof target.reasoningEffort === 'string' && target.reasoningEffort !== ''
    ? `${target.provider}/${target.model} @ ${target.reasoningEffort}`
    : `${target.provider}/${target.model}`
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`
}

function cost(value: number): string {
  return `$${value.toFixed(2)}`
}

function timeOf(at: string): string {
  const parsed = Date.parse(at)
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(11, 16) : at
}

function classText(routeClass: RouteClass): string {
  return routeClass === 'default' ? 'default' : routeClass
}

/**
 * The read-only answer to "is the engine doing anything?" — one card with the mode, the
 * routes in effect, the counters and the last turns. Every number here is measured; an
 * empty card says why it is empty instead of looking healthy.
 */
export function buildDashboardView(input: DashboardInput): Record<string, unknown> {
  const modelCount = input.health.modelsKnown
  const children: Array<Record<string, unknown>> = []

  if (input.mode === 'passive') {
    children.push({
      type: 'callout',
      tone: 'warn',
      text: '**Passive mode**: the engine only registers tools. It does not route turns, so no attempt will ever appear here. Switch Mode to Assisted in the plugin’s settings to let it route.',
    })
  }
  if (modelCount === 0) {
    const configured = input.routesConfigured ?? []
    children.push({
      type: 'callout',
      tone: 'warn',
      text: configured.length === 0
        ? 'No model catalog yet: this host has not reported the models it serves, so capability checks and the route dropdowns stay empty. Configured routes below still run.'
        : `No model catalog yet: this host has not reported the models it serves, so capability checks and the route dropdowns stay empty. `
          + `${configured.length} route${configured.length === 1 ? '' : 's'} are configured explicitly (below) and still run.`,
    })
  }
  if (input.breakers.length > 0) {
    children.push({
      type: 'callout',
      tone: 'warn',
      text: `${input.breakers.length} route${input.breakers.length === 1 ? '' : 's'} skipped after repeated failures (open circuit breaker). They recover after the cooldown.`,
    })
  }

  children.push({
    type: 'row',
    children: [
      { type: 'metric', label: 'Completed turns', value: String(input.metrics.attempts), caption: 'recorded when a routed turn ends' },
      { type: 'metric', label: 'Route decisions', value: String(input.metrics.decisions), caption: 'one per turn the engine routed' },
      { type: 'metric', label: 'Success', value: percent(input.metrics.successRate), tone: input.metrics.successRate >= 0.9 ? 'good' : input.metrics.successRate >= 0.5 ? 'warn' : 'bad' },
      { type: 'metric', label: 'Estimated cost', value: cost(input.metrics.costUsd), caption: input.metrics.pricedAttempts === 0 ? 'no price cards configured — DSH publishes no prices' : `${input.metrics.pricedAttempts} priced turns` },
    ],
  })

  children.push({
    type: 'table',
    columns: [
      { key: 'class', label: 'Class' },
      { key: 'route', label: 'Route' },
      { key: 'attempts', label: 'Turns' },
      { key: 'success', label: 'Success' },
    ],
    rows: ROUTE_ROWS.map(({ label, routeClass }) => {
      const stats = input.metrics.byClass.find(entry => entry.routeClass === routeClass)
      const route = routeText(input.models[routeClass]) || routeText(input.derived[routeClass])
      return [label, route === '' ? 'auto — not configured' : route, String(stats?.attempts ?? 0), stats === undefined ? '—' : percent(stats.successRate)]
    }),
  })

  children.push({
    type: 'table',
    columns: [
      { key: 'at', label: 'Time' },
      { key: 'class', label: 'Class' },
      { key: 'route', label: 'Model' },
      { key: 'ok', label: 'Result' },
    ],
    rows: input.recent.slice(-5).reverse().map(attempt => [
      timeOf(attempt.at),
      classText(attempt.routeClass),
      `${attempt.route.provider}/${attempt.route.model}`,
      attempt.ok ? 'ok' : `failed${attempt.failureCode === undefined ? '' : ` (${attempt.failureCode})`}`,
    ]),
  })

  const health = input.health
  const configuredCount = (input.routesConfigured ?? []).length
  children.push({
    type: 'text',
    tone: 'muted',
    text: `Engine ${health.state} · v${health.version} · ${modelCount} model${modelCount === 1 ? '' : 's'} discovered · `
      + `${configuredCount} route${configuredCount === 1 ? '' : 's'} configured · `
      + `llm ${health.capabilities.llm ? 'ok' : 'missing'} · DS Bot ${health.capabilities.dsBot ? 'ok' : 'not attached'}. `
      + 'Counters are in memory and reset when the app restarts; Settings → Usage is the durable record of model spend.',
  })

  return { type: 'stack', children }
}

export function dashboardPayload(input: DashboardInput): Record<string, unknown> {
  return {
    instructions: 'Render this with show_view (no await_reply): call show_view with exactly { title, view } below. Then tell the user the one number that matters in plain words.',
    show_view: { title: 'Agent Intelligence Engine', view: buildDashboardView(input) },
  }
}
