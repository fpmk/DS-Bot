import type { AieConfig } from './config.ts'
import { resolveConfig, resolveModelValue } from './config.ts'
import { describeError } from './errors.ts'
import { HealthTracker } from './health.ts'
import { Logger } from './logger.ts'
import { MetricsStore } from './metrics.ts'
import type { CapabilitySource } from './router/capabilities.ts'
import { CapabilityIndex } from './router/capabilities.ts'
import type { DerivedRoutes } from './router/derive.ts'
import { deriveRoutes } from './router/derive.ts'
import { estimateCost, RateTable } from './router/cost.ts'
import { classify as classifyOperation } from './router/classifier.ts'
import { ModelRouter } from './router/router.ts'
import type { RouteOptions } from './router/router.ts'
import { ExecutionEngine } from './execution/index.ts'
import type { ConfigStore } from '../config/index.ts'
import type { ExecutionHost, ExecutionOptions, ExecutionPlan, ExecutionReport } from './execution/index.ts'
import { buildExecutionPlanPrompt, parseExecutionPlan } from './execution/planner.ts'
import type {
  AttemptRecord,
  Classification,
  EngineHealth,
  IntegrationMode,
  InternalCallPurpose,
  MetricsSummary,
  ModelCallRecord,
  Operation,
  OperationCategory,
  RouteClass,
  RouteDecision,
  RouteTarget,
  TaskAccounting,
  Usage,
} from './types.ts'

export interface ModelSelectable {
  model?: { select(selection: { provider: string; model: string; reasoningEffort?: string }): unknown }
}

export interface AgentLookup {
  get?(id: string): unknown
  list?(): unknown[]
}

export interface ServiceOptions {
  config?: unknown
  logger?: Logger
  llm?: CapabilitySource
  now?: () => number
}

export interface AttemptInput {
  route: RouteTarget
  routeClass: RouteClass
  category: OperationCategory
  ok: boolean
  taskId?: string
  agentId?: string
  failureCode?: string
  latencyMs?: number
  usage?: Usage
  at?: string
}

export interface BudgetReport {
  taskId: string
  costUsd: number
  attempts: number
  pricedAttempts: number
  maxCostUsdPerTask?: number
  maxLlmCallsPerTask?: number
  exhausted: boolean
}

/**
 * The engine's host-agnostic façade. Everything it returns is data; it never touches a
 * session unless a caller explicitly applies a decision to an agent.
 */
function mergeConfig(current: AieConfig, patch: Record<string, unknown>): Record<string, unknown> {
  const nested = (key: 'routing' | 'features' | 'limits' | 'models') => ({
    ...(current[key] as Record<string, unknown>),
    ...(patch[key] === undefined ? {} : (patch[key] as Record<string, unknown>)),
  })
  const weightsPatch = (patch.routing as Record<string, unknown> | undefined)?.weights as Record<string, unknown> | undefined
  return {
    ...current,
    ...patch,
    models: nested('models'),
    features: nested('features'),
    routing: {
      ...nested('routing'),
      weights: weightsPatch === undefined ? { ...current.routing.weights } : { ...current.routing.weights, ...weightsPatch },
    },
    limits: nested('limits'),
  }
}

/**
 * Route classes the plugin uses for the model calls it makes for itself.
 *
 * A turn is routed once, at its boundary. Everything the plugin does *inside* a turn is
 * not the turn: UI-test planning, vision locating and every execution step are internal
 * calls, and they run on these classes whatever the turn's route happens to be. Planning
 * a user-visible turn (`decision`/`reasoning`) is the one thing that keeps its route.
 */
export const INTERNAL_ROUTE_CLASS: Readonly<Record<InternalCallPurpose, RouteClass>> = Object.freeze({
  'ui-test-plan': 'fast',
  'vision-locate': 'fast',
  'vision-analyze': 'fast',
  // Re-checking a decision already taken is a cheap confirmation, not a new analysis.
  'vision-recheck': 'economy',
  'execution-step': 'fast',
  'cheap-retry': 'economy',
})

/** The purposes that belong to a turn rather than to an internal call. */
export type TurnLevelPurpose = 'decision' | 'reasoning'

/**
 * Normalize the host's model service before capability discovery.
 *
 * DSH describes a provider as `{ id, name }`, and `name` is a human label, not the route
 * key `listModels` expects. Passing the label through made every catalog read answer with
 * nothing, so the engine reported `modelsKnown: 0` while the host served models. The
 * route key is `id`; strings and records with `provider` are accepted for other hosts.
 */
function normalizeCapabilitySource(source: CapabilitySource | undefined): CapabilitySource | undefined {
  if (source === undefined) return undefined
  const listProviders = source.listProviders
  const listModels = source.listModels
  if (typeof listProviders !== 'function' && typeof listModels !== 'function') return undefined
  return {
    ...(listProviders === undefined ? {} : {
      listProviders: () => {
        const raw = listProviders.call(source)
        if (raw !== null && typeof raw === 'object' && typeof (raw as { then?: unknown }).then === 'function') {
          return Promise.resolve(raw).then(entries => normalizeProviders(entries))
        }
        return normalizeProviders(raw)
      },
    }),
    ...(listModels === undefined ? {} : {
      listModels: (provider: string) => listModels.call(source, provider),
    }),
  }
}

function normalizeProviders(value: unknown): unknown {
  if (!Array.isArray(value)) return value
  return value.map(entry => {
    if (typeof entry === 'string') return entry
    const item = entry !== null && typeof entry === 'object' ? entry as Record<string, unknown> : {}
    const key = item.id ?? item.provider ?? item.route ?? item.name
    return typeof key === 'string' ? { provider: key } : entry
  })
}

/** The distinct `provider/model` routes the configuration names, however it names them. */
function configuredRoutes(config: AieConfig): RouteTarget[] {
  const seen = new Map<string, RouteTarget>()
  for (const value of Object.values(config.models)) {
    if (value === undefined) continue
    const resolved = resolveModelValue(value, config.modelAliases)
    if (resolved.target === undefined) continue
    const { provider, model } = resolved.target
    seen.set(`${provider}/${model}`, resolved.target)
  }
  return [...seen.values()]
}

/**
 * Fold an execution report into the accounting a report needs: wall time, model calls,
 * and the route each call used. The report already carries the per-step data; this is the
 * one shape a user can check without reading the steps.
 */
export function accountingOf(report: ExecutionReport): TaskAccounting {
  const calls: ModelCallRecord[] = report.steps
    .filter((step): step is typeof step & { route: RouteTarget } => step.kind === 'llm' && step.route !== undefined)
    .map(step => ({ step: step.id, route: step.route, durationMs: step.durationMs }))
  return {
    taskId: report.taskId,
    wallMs: report.durationMs,
    modelCalls: report.llmCalls,
    routes: calls,
  }
}

/** The same accounting, built from the ledger's attempt records for one task. */
export function accountingFromAttempts(taskId: string, attempts: AttemptRecord[]): TaskAccounting {
  const rows = attempts.filter(attempt => attempt.taskId === taskId)
  return {
    taskId,
    wallMs: rows.reduce((sum, attempt) => sum + (attempt.latencyMs ?? 0), 0),
    modelCalls: rows.length,
    routes: rows.map(attempt => ({
      step: attempt.category,
      route: attempt.route,
      routeClass: attempt.routeClass,
      durationMs: attempt.latencyMs ?? 0,
    })),
  }
}

export class AgentIntelligence {
  private current: AieConfig
  readonly metrics = new MetricsStore()
  readonly capabilities: CapabilityIndex
  private currentRates: RateTable
  private currentRouter: ModelRouter
  readonly health: HealthTracker
  private readonly logger: Logger
  private agents: AgentLookup | undefined
  private derived: DerivedRoutes = {}
  private host: ExecutionHost = {}
  private configStore: ConfigStore | undefined

  get config(): AieConfig {
    return this.current
  }

  get rates(): RateTable {
    return this.currentRates
  }

  get router(): ModelRouter {
    return this.currentRouter
  }

  constructor(options: ServiceOptions = {}) {
    this.current = resolveConfig(options.config)
    this.logger = options.logger ?? new Logger(this.current.logLevel)
    this.currentRates = new RateTable(this.current.pricing)
    this.capabilities = new CapabilityIndex(normalizeCapabilitySource(options.llm))
    this.health = new HealthTracker(this.current.mode)
    this.currentRouter = new ModelRouter({
      config: this.current,
      capabilities: this.capabilities,
      metrics: this.metrics,
      rates: this.currentRates,
      derived: () => this.derived,
      ...(options.now === undefined ? {} : { now: options.now }),
    })
    this.health.noteCapabilities({ llm: options.llm !== undefined, pricingCards: this.currentRates.size })
    this.health.noteModels(this.capabilities.refresh())
    this.derived = deriveRoutes(this.capabilities)
    void this.capabilities.whenSettled().then(size => {
      this.health.noteModels(size)
      this.derived = deriveRoutes(this.capabilities)
    }, () => {})
  }

  get mode(): IntegrationMode {
    return this.current.mode
  }

  /** Apply a runtime configuration patch (mode, routes, pricing, limits, routing). The
   * patch is validated as a whole before anything changes, so a bad edit is rejected. */
  reconfigure(patch: Record<string, unknown>): AieConfig {
    const next = resolveConfig(mergeConfig(this.current, patch))
    this.current = next
    this.currentRates = new RateTable(next.pricing)
    this.currentRouter = new ModelRouter({
      config: next,
      capabilities: this.capabilities,
      metrics: this.metrics,
      rates: this.currentRates,
      derived: () => this.derived,
    })
    this.health.noteMode(next.mode)
    this.health.noteCapabilities({ pricingCards: this.currentRates.size })
    this.logger.info('aie: configuration updated (mode=%s)', next.mode)
    return next
  }

  /** Attach or detach the host model service without rebuilding the engine. */
  useLlm(source: CapabilitySource | undefined): void {
    try {
      const count = this.capabilities.setSource(normalizeCapabilitySource(source))
      this.health.noteCapabilities({ llm: source !== undefined })
      this.health.noteModels(count)
      void this.capabilities.whenSettled().then(size => {
        this.health.noteModels(size)
        this.derived = deriveRoutes(this.capabilities)
      }, () => {})
    } catch (error) {
      // A broken model service degrades discovery; it must not break the host.
      this.health.noteError(error)
      this.logger.warn('aie: attaching the model service failed:', describeError(error))
    }
  }

  useAgents(source: AgentLookup | undefined): void {
    try {
      this.agents = source
      this.health.noteCapabilities({ agents: source !== undefined })
    } catch (error) {
      this.health.noteError(error)
      this.logger.warn('aie: attaching the agents service failed:', describeError(error))
    }
  }

  attachConfigStore(store: ConfigStore | undefined): void {
    this.configStore = store
  }

  /** Persist the editable subset of a runtime configuration patch. */
  async persistConfig(patch: Record<string, unknown>): Promise<boolean> {
    if (this.configStore === undefined) return false
    try {
      await this.configStore.save(patch)
      return true
    } catch (error) {
      this.health.noteError(error)
      this.logger.warn('aie: persisting the configuration failed:', describeError(error))
      return false
    }
  }

  /** Apply a stored patch found at boot; an invalid one is reported and skipped. */
  async loadPersistedConfig(): Promise<boolean> {
    if (this.configStore === undefined) return false
    const patch = await this.configStore.load()
    if (patch === undefined) return false
    try {
      this.reconfigure(patch)
      return true
    } catch (error) {
      this.health.noteError(error)
      this.logger.warn('aie: the stored configuration is invalid and was ignored:', describeError(error))
      return false
    }
  }

  /** Supply or replace the hooks the execution engine calls (model calls, tools). */
  useHost(host: ExecutionHost): void {
    this.host = { ...this.host, ...host }
  }

  /**
   * Plan with the decision route when the host can call a model, then run the plan: the
   * plan itself is data, so a bad answer simply falls back to the deterministic plan.
   */
  private async planExecution(objective: string, taskId: string): Promise<ExecutionPlan | undefined> {
    const complete = this.host.complete
    if (complete === undefined) return undefined
    const decision = this.route({ text: objective.slice(0, 500), routeClass: 'decision' })
    if (decision.route === null) return undefined
    try {
      const answer = await complete({ prompt: buildExecutionPlanPrompt(objective), route: decision.route, taskId })
      return parseExecutionPlan(answer.text, objective)
    } catch (error) {
      this.health.noteError(error)
      return undefined
    }
  }

  /**
   * Route one model call the plugin makes for itself.
   *
   * The turn's route is irrelevant here: a QA plan step, a vision locate or an execution
   * step runs on the class `INTERNAL_ROUTE_CLASS` names, so a long turn cannot make its
   * own sub-calls expensive, and an internal failure escalates inside its own class
   * instead of dragging the turn with it.
   */
  routeInternal(purpose: InternalCallPurpose, operation: Operation = {}): RouteDecision {
    const routeClass = INTERNAL_ROUTE_CLASS[purpose]
    const decision = this.router.route({ ...operation, routeClass })
    return { ...decision, reason: `internal ${purpose} → ${routeClass}: ${decision.reason}` }
  }

  /**
   * The router the execution engine sees. Every step it runs is an internal call, so its
   * route is forced to `fast`, and its failure path retries on `economy` — a cheap retry,
   * not another strong turn.
   */
  private internalRouter(): ModelRouter {
    const router = this.router
    const wrapped = Object.create(router) as ModelRouter
    wrapped.route = ((operation: Operation, options: RouteOptions = {}) => {
      const routeClass = INTERNAL_ROUTE_CLASS['execution-step']
      return router.route({ ...operation, routeClass }, options)
    }) as ModelRouter['route']
    wrapped.escalate = ((operation: Operation, decision: RouteDecision) => {
      const exclude = decision.route === null ? [] : [decision.route]
      const next = router.route(
        { ...operation, routeClass: INTERNAL_ROUTE_CLASS['cheap-retry'] },
        { exclude, escalations: decision.escalations + 1 },
      )
      return next.route === null ? null : next
    }) as ModelRouter['escalate']
    return wrapped
  }

  /** Run one plan: route operations, verify what code can verify, recover, report. */
  async execute(options: ExecutionOptions): Promise<ExecutionReport> {
    const engine = new ExecutionEngine({
      config: this.config,
      router: this.internalRouter(),
      metrics: this.metrics,
      rates: this.rates,
      host: this.host,
    })
    const plan = options.plan ?? await this.planExecution(options.objective, options.taskId ?? 'aie-plan')
    return engine.run({ ...options, ...(plan === undefined ? {} : { plan }) })
  }

  /** Re-discover models after the host reports a catalog change. */
  refreshCapabilities(): void {
    try {
      this.capabilities.refresh()
      void this.capabilities.whenSettled().then(size => {
        this.health.noteModels(size)
        this.derived = deriveRoutes(this.capabilities)
      }, () => {})
    } catch (error) {
      this.health.noteError(error)
    }
  }

  noteDsBot(attached: boolean): void {
    this.health.noteCapabilities({ dsBot: attached })
  }

  classify(operation: Operation): Classification {
    return classifyOperation(operation)
  }

  route(operation: Operation, options: RouteOptions = {}): RouteDecision {
    const decision = this.router.route(operation, options)
    this.health.noteBreakers(this.router.openBreakers().length)
    return decision
  }

  /** The next decision after a failure, or null when the ladder is exhausted. */
  escalate(operation: Operation, decision: RouteDecision, failureCode?: string): RouteDecision | null {
    const next = this.router.escalate(operation, decision, failureCode)
    this.health.noteBreakers(this.router.openBreakers().length)
    return next
  }

  /** Apply a decision to a live agent. The caller must do this between steps; changing a
   * route after a step has begun is rejected by the host loop. */
  async applyToAgent(agent: ModelSelectable, decision: RouteDecision): Promise<{ applied: boolean; reason?: string }> {
    if (decision.route === null) return { applied: false, reason: decision.reason }
    const select = agent.model?.select
    if (typeof select !== 'function') return { applied: false, reason: 'this agent has no model selection API' }
    const route = decision.route
    const selection = {
      provider: route.provider,
      model: route.model,
      ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
    }
    try {
      await select.call(agent.model, selection)
      return { applied: true }
    } catch (error) {
      this.health.noteError(error)
      this.logger.warn('aie: applying route failed:', describeError(error))
      return { applied: false, reason: describeError(error) }
    }
  }

  /** Find a live agent by id when the host's agents service is attached. */
  findAgent(agentId: string): unknown {
    try {
      return this.agents?.get?.(agentId)
    } catch {
      return undefined
    }
  }

  recordAttempt(input: AttemptInput): AttemptRecord {
    const usd = input.usage === undefined ? undefined : estimateCost(this.rates.find(input.route.provider, input.route.model), input.usage)
    const attempt: AttemptRecord = {
      at: input.at ?? new Date().toISOString(),
      route: input.route,
      routeClass: input.routeClass,
      category: input.category,
      ok: input.ok,
      ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
      ...(input.agentId === undefined ? {} : { agentId: input.agentId }),
      ...(input.failureCode === undefined ? {} : { failureCode: input.failureCode }),
      ...(input.latencyMs === undefined ? {} : { latencyMs: input.latencyMs }),
      ...(input.usage === undefined ? {} : { usage: input.usage }),
      ...(usd === undefined ? {} : { costUsd: usd }),
    }
    this.router.recordAttempt(attempt)
    this.health.noteBreakers(this.router.openBreakers().length)
    return attempt
  }

  budget(taskId: string): BudgetReport {
    const spend = this.metrics.taskSpend(taskId)
    const { maxCostUsdPerTask, maxLlmCallsPerTask } = this.current.limits
    const costExhausted = maxCostUsdPerTask !== undefined && spend.costUsd >= maxCostUsdPerTask
    const callsExhausted = maxLlmCallsPerTask !== undefined && spend.attempts >= maxLlmCallsPerTask
    return {
      taskId,
      costUsd: spend.costUsd,
      attempts: spend.attempts,
      pricedAttempts: spend.priced,
      ...(maxCostUsdPerTask === undefined ? {} : { maxCostUsdPerTask }),
      ...(maxLlmCallsPerTask === undefined ? {} : { maxLlmCallsPerTask }),
      exhausted: costExhausted || callsExhausted,
    }
  }

  status(): {
    mode: IntegrationMode
    health: EngineHealth
    models: AieConfig['models']
    derived: DerivedRoutes
    /** Distinct `provider/model` routes the configuration names, even before discovery. */
    routesConfigured: RouteTarget[]
    breakers: ReturnType<ModelRouter['openBreakers']>
    metrics: MetricsSummary
  } {
    return {
      mode: this.mode,
      health: this.health.report(),
      models: { ...this.current.models },
      derived: { ...this.derived },
      routesConfigured: configuredRoutes(this.current),
      breakers: this.router.openBreakers(),
      metrics: this.metrics.summary(),
    }
  }

  summary(limit = 20): { metrics: MetricsSummary; recent: AttemptRecord[] } {
    return { metrics: this.metrics.summary(), recent: this.metrics.recentAttempts(limit) }
  }

  dispose(): void {
    this.metrics.reset()
    this.useLlm(undefined)
    this.useAgents(undefined)
  }
}
