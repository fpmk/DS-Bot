import { AieError } from './errors.ts'
import type { IntegrationMode, LogLevel, PricingCard, RouteClass, RouteTarget } from './types.ts'

export interface FeatureFlags {
  modelRouting: boolean
  browserIntelligence: boolean
  visualRecognition: boolean
  autonomousTesting: boolean
  recovery: boolean
}

export interface RoutingWeights {
  success: number
  cost: number
  latency: number
}

export interface RoutingSettings {
  /** Apply routing to live turns. Ignored in passive mode, which never touches a turn. */
  autoRoute: boolean
  maxEscalationsPerTask: number
  breakerFailureThreshold: number
  breakerCooldownMs: number
  weights: RoutingWeights
}

export interface EngineLimits {
  maxConcurrentTasks: number
  maxCostUsdPerTask?: number
  maxLlmCallsPerTask?: number
}

export interface AieConfig {
  mode: IntegrationMode
  models: Partial<Record<RouteClass, string | RouteTarget>>
  modelAliases: Record<string, RouteTarget>
  features: FeatureFlags
  routing: RoutingSettings
  pricing: PricingCard[]
  limits: EngineLimits
  logLevel: LogLevel
}

const MODES: IntegrationMode[] = ['passive', 'assisted', 'managed']
const ROUTE_CLASSES: RouteClass[] = ['default', 'fast', 'economy', 'reasoning', 'vision', 'decision']
const LOG_LEVELS: LogLevel[] = ['silent', 'error', 'warn', 'info', 'debug']
const TOP_KEYS = ['mode', 'models', 'modelAliases', 'features', 'routing', 'pricing', 'limits', 'logLevel']
const FEATURE_KEYS = ['modelRouting', 'browserIntelligence', 'visualRecognition', 'autonomousTesting', 'recovery']
const ROUTING_KEYS = ['autoRoute', 'maxEscalationsPerTask', 'breakerFailureThreshold', 'breakerCooldownMs', 'weights']
const WEIGHT_KEYS = ['success', 'cost', 'latency']
const LIMIT_KEYS = ['maxConcurrentTasks', 'maxCostUsdPerTask', 'maxLlmCallsPerTask']
const PRICING_KEYS = ['provider', 'model', 'inputPerMillion', 'cachedInputPerMillion', 'outputPerMillion', 'currency', 'updatedAt', 'source']
const TARGET_KEYS = ['provider', 'model', 'reasoningEffort']

export const DEFAULT_CONFIG: AieConfig = deepFreeze({
  mode: 'passive',
  models: {},
  modelAliases: {},
  features: {
    modelRouting: true,
    browserIntelligence: false,
    visualRecognition: false,
    autonomousTesting: false,
    recovery: true,
  },
  routing: {
    autoRoute: true,
    maxEscalationsPerTask: 2,
    breakerFailureThreshold: 3,
    breakerCooldownMs: 60_000,
    weights: { success: 1, cost: 0.5, latency: 0.3 },
  },
  pricing: [],
  limits: { maxConcurrentTasks: 2 },
  logLevel: 'info',
} as AieConfig)

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
    Object.freeze(value)
  }
  return value
}

function fail(path: string, message: string): never {
  throw new AieError('INVALID_CONFIG', `Invalid configuration at ${path}: ${message}`)
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(path, 'must be an object')
  return value as Record<string, unknown>
}

function onlyKeys(value: Record<string, unknown>, allowed: string[], path: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(`${path}.${key}`, `unknown setting (allowed: ${allowed.join(', ')})`)
  }
}

function text(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') fail(path, 'must be a non-empty string')
  return value.trim()
}

function optionalText(value: unknown, path: string): string | undefined {
  return value === undefined ? undefined : text(value, path)
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, 'must be true or false')
  return value
}

function integer(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(path, `must be an integer from ${min} to ${max}`)
  }
  return value
}

function positiveNumber(value: unknown, path: string, allowZero = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) {
    fail(path, allowZero ? 'must be a number of 0 or more' : 'must be a number above 0')
  }
  return value
}

function routeTarget(value: unknown, path: string): RouteTarget {
  const item = record(value, path)
  onlyKeys(item, TARGET_KEYS, path)
  const target: RouteTarget = { provider: text(item.provider, `${path}.provider`), model: text(item.model, `${path}.model`) }
  const effort = optionalText(item.reasoningEffort, `${path}.reasoningEffort`)
  if (effort !== undefined) target.reasoningEffort = effort
  return target
}

function models(value: unknown): Partial<Record<RouteClass, string | RouteTarget>> {
  const item = record(value, 'models')
  for (const key of Object.keys(item)) {
    if (!ROUTE_CLASSES.includes(key as RouteClass)) fail(`models.${key}`, `unknown route class (allowed: ${ROUTE_CLASSES.join(', ')})`)
  }
  const result: Partial<Record<RouteClass, string | RouteTarget>> = {}
  for (const routeClass of ROUTE_CLASSES) {
    const entry = item[routeClass]
    if (entry === undefined) continue
    result[routeClass] = typeof entry === 'string'
      ? text(entry, `models.${routeClass}`)
      : routeTarget(entry, `models.${routeClass}`)
  }
  return result
}

function aliases(value: unknown): Record<string, RouteTarget> {
  const item = record(value, 'modelAliases')
  const result: Record<string, RouteTarget> = {}
  for (const [name, target] of Object.entries(item)) {
    if (name.trim() === '') fail('modelAliases', 'alias names must not be empty')
    result[name] = routeTarget(target, `modelAliases.${name}`)
  }
  return result
}

function features(value: unknown): FeatureFlags {
  const item = record(value, 'features')
  onlyKeys(item, FEATURE_KEYS, 'features')
  const result: FeatureFlags = { ...DEFAULT_CONFIG.features }
  for (const key of FEATURE_KEYS) {
    const entry = item[key]
    if (entry !== undefined) result[key as keyof FeatureFlags] = boolean(entry, `features.${key}`)
  }
  return result
}

function routing(value: unknown): RoutingSettings {
  const item = record(value, 'routing')
  onlyKeys(item, ROUTING_KEYS, 'routing')
  const defaults = DEFAULT_CONFIG.routing
  const weightsValue = item.weights === undefined ? undefined : record(item.weights, 'routing.weights')
  if (weightsValue !== undefined) onlyKeys(weightsValue, WEIGHT_KEYS, 'routing.weights')
  const weights: RoutingWeights = { ...defaults.weights }
  for (const key of WEIGHT_KEYS) {
    const entry = weightsValue?.[key]
    if (entry !== undefined) weights[key as keyof RoutingWeights] = positiveNumber(entry, `routing.weights.${key}`, true)
  }
  return {
    autoRoute: item.autoRoute === undefined ? defaults.autoRoute : boolean(item.autoRoute, 'routing.autoRoute'),
    maxEscalationsPerTask: item.maxEscalationsPerTask === undefined
      ? defaults.maxEscalationsPerTask
      : integer(item.maxEscalationsPerTask, 'routing.maxEscalationsPerTask', 0, 10),
    breakerFailureThreshold: item.breakerFailureThreshold === undefined
      ? defaults.breakerFailureThreshold
      : integer(item.breakerFailureThreshold, 'routing.breakerFailureThreshold', 1, 100),
    breakerCooldownMs: item.breakerCooldownMs === undefined
      ? defaults.breakerCooldownMs
      : integer(item.breakerCooldownMs, 'routing.breakerCooldownMs', 0, 86_400_000),
    weights,
  }
}

function pricing(value: unknown): PricingCard[] {
  if (!Array.isArray(value)) fail('pricing', 'must be an array of price cards')
  return value.map((entry, index) => {
    const path = `pricing[${index}]`
    const item = record(entry, path)
    onlyKeys(item, PRICING_KEYS, path)
    const card: PricingCard = {
      provider: text(item.provider, `${path}.provider`),
      model: text(item.model, `${path}.model`),
      inputPerMillion: positiveNumber(item.inputPerMillion, `${path}.inputPerMillion`, true),
      outputPerMillion: positiveNumber(item.outputPerMillion, `${path}.outputPerMillion`, true),
    }
    if (item.cachedInputPerMillion !== undefined) {
      card.cachedInputPerMillion = positiveNumber(item.cachedInputPerMillion, `${path}.cachedInputPerMillion`, true)
    }
    const currency = optionalText(item.currency, `${path}.currency`)
    if (currency !== undefined) card.currency = currency
    const updatedAt = optionalText(item.updatedAt, `${path}.updatedAt`)
    if (updatedAt !== undefined) card.updatedAt = updatedAt
    const source = optionalText(item.source, `${path}.source`)
    if (source !== undefined) card.source = source
    return card
  })
}

function limits(value: unknown): EngineLimits {
  const item = record(value, 'limits')
  onlyKeys(item, LIMIT_KEYS, 'limits')
  const result: EngineLimits = {
    maxConcurrentTasks: item.maxConcurrentTasks === undefined
      ? DEFAULT_CONFIG.limits.maxConcurrentTasks
      : integer(item.maxConcurrentTasks, 'limits.maxConcurrentTasks', 1, 64),
  }
  if (item.maxCostUsdPerTask !== undefined) {
    result.maxCostUsdPerTask = positiveNumber(item.maxCostUsdPerTask, 'limits.maxCostUsdPerTask')
  }
  if (item.maxLlmCallsPerTask !== undefined) {
    result.maxLlmCallsPerTask = integer(item.maxLlmCallsPerTask, 'limits.maxLlmCallsPerTask', 1, 1_000)
  }
  return result
}

/** Validate a raw plugin config and fill in defaults. Throws AieError('INVALID_CONFIG'). */
export function resolveConfig(raw: unknown = {}): AieConfig {
  if (raw === undefined || raw === null) raw = {}
  const item = record(raw, 'config')
  onlyKeys(item, TOP_KEYS, 'config')
  const mode = item.mode === undefined ? DEFAULT_CONFIG.mode : text(item.mode, 'config.mode')
  if (!MODES.includes(mode as IntegrationMode)) fail('config.mode', `must be one of ${MODES.join(', ')}`)
  const logLevel = item.logLevel === undefined ? DEFAULT_CONFIG.logLevel : text(item.logLevel, 'config.logLevel')
  if (!LOG_LEVELS.includes(logLevel as LogLevel)) fail('config.logLevel', `must be one of ${LOG_LEVELS.join(', ')}`)
  return deepFreeze({
    mode: mode as IntegrationMode,
    models: item.models === undefined ? {} : models(item.models),
    modelAliases: item.modelAliases === undefined ? {} : aliases(item.modelAliases),
    features: item.features === undefined ? { ...DEFAULT_CONFIG.features } : features(item.features),
    routing: item.routing === undefined ? routing({}) : routing(item.routing),
    pricing: item.pricing === undefined ? [] : pricing(item.pricing),
    limits: item.limits === undefined ? limits({}) : limits(item.limits),
    logLevel: logLevel as LogLevel,
  })
}

/**
 * Turn a configured model value into a concrete route. A string is either an alias
 * name or a `provider/model` pair; anything unresolved returns a reason instead of
 * throwing, so a wrong route degrades to "no route" rather than breaking a turn.
 */
export function resolveModelValue(
  value: string | RouteTarget | undefined,
  modelAliases: Record<string, RouteTarget>,
): { target?: RouteTarget; reason?: string } {
  if (value === undefined) return { reason: 'no model configured for this route class' }
  if (typeof value !== 'string') return { target: value }
  const alias = modelAliases[value]
  if (alias !== undefined) return { target: alias }
  const slash = value.indexOf('/')
  if (slash > 0 && slash < value.length - 1) {
    return { target: { provider: value.slice(0, slash), model: value.slice(slash + 1) } }
  }
  return { reason: `model "${value}" is neither a known alias nor a "provider/model" pair` }
}
