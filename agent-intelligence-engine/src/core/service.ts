import type { AieConfig } from './config.ts'
import { resolveConfig } from './config.ts'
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
  MetricsSummary,
  Operation,
  OperationCategory,
  RouteClass,
  RouteDecision,
  RouteTarget,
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
    this.capabilities = new CapabilityIndex(options.llm)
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
      const count = this.capabilities.setSource(source)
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

  /** Run one plan: route operations, verify what code can verify, recover, report. */
  async execute(options: ExecutionOptions): Promise<ExecutionReport> {
    const engine = new ExecutionEngine({
      config: this.config,
      router: this.router,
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
    breakers: ReturnType<ModelRouter['openBreakers']>
    metrics: MetricsSummary
  } {
    return {
      mode: this.mode,
      health: this.health.report(),
      models: { ...this.current.models },
      derived: { ...this.derived },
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
