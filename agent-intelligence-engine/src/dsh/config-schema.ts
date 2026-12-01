// The GUI settings surface. DSH exposes a plugin's Config schema fields marked
// `.volatile()` as an editable settings form keyed by the row id, so the client page
// below reads and writes exactly these fields. Extraction is dynamic: on a host
// without schemastery the plugin still runs, it just shows no settings form.
interface SchemaLike {
  volatile(): SchemaLike
  default(value: unknown): SchemaLike
  description(text: string): SchemaLike
}

interface SchemaObjectLike extends SchemaLike {
  dict: Record<string, SchemaLike>
}

interface ZLike {
  object(shape: Record<string, SchemaLike>): SchemaObjectLike
  union(items: SchemaLike[]): SchemaLike
  const(value: string): SchemaLike
  boolean(): SchemaLike
  number(): SchemaLike
  string(): SchemaLike
}

export const ROW_ID = 'agent-intelligence-engine'

export const GUI_FIELDS = ['mode', 'autoRoute', 'fast', 'economy', 'reasoning', 'vision', 'decision', 'maxCostUsdPerTask', 'maxLlmCallsPerTask', 'pricingJson'] as const

export const ROUTE_FIELDS = ['fast', 'economy', 'reasoning', 'vision', 'decision'] as const
export type RouteField = (typeof ROUTE_FIELDS)[number]

/** One model the host serves, as the settings form offers it. */
export interface GuiModelChoice {
  provider: string
  model: string
  /** Whether the model takes image input; the vision route needs one that does. */
  images?: boolean
  /** The reasoning efforts this model advertises; the effort selects offer their union. */
  efforts?: string[]
}

/** The choices the route selects offer. */
export interface GuiChoices {
  models: GuiModelChoice[]
  /** Configured route aliases, which stay selectable. */
  aliases?: string[]
  /** The routes in the running configuration; kept selectable when the catalog lost them. */
  current?: Partial<Record<RouteField, string>>
  /** The reasoning effort configured for each route, as the route's model spells it. */
  currentEfforts?: Partial<Record<RouteField, string>>
}

let schema: ZLike | undefined
let root: SchemaObjectLike | undefined
let offeredSignature: string | undefined

try {
  schema = (await import('@deepseek-ai/schemastery')).default as unknown as ZLike
  const z = schema
  root = z.object({
    mode: z.union([z.const('passive'), z.const('assisted'), z.const('managed')]).default('passive').volatile(),
    autoRoute: z.boolean().default(true).volatile(),
    fast: z.string().default('').volatile(),
    economy: z.string().default('').volatile(),
    reasoning: z.string().default('').volatile(),
    vision: z.string().default('').volatile(),
    decision: z.string().default('').volatile(),
    // Reasoning effort travels with each route, not with the plugin: a planning route and
    // a vision route rarely want the same depth.
    fastEffort: z.string().default('').volatile(),
    economyEffort: z.string().default('').volatile(),
    reasoningEffort: z.string().default('').volatile(),
    visionEffort: z.string().default('').volatile(),
    decisionEffort: z.string().default('').volatile(),
    maxCostUsdPerTask: z.number().default(0).volatile(),
    maxLlmCallsPerTask: z.number().default(0).volatile(),
    pricingJson: z.string().default('').volatile(),
  })
} catch {
  // No settings schema on this host; the engine works from its own config file instead.
}

export const Config = root

function routeSelect(z: ZLike, models: GuiModelChoice[], aliases: string[], current: string): SchemaLike {
  const parts: SchemaLike[] = []
  const seen = new Set<string>()
  const offer = (value: string, label: string): void => {
    if (seen.has(value)) return
    seen.add(value)
    parts.push(z.const(value).description(label))
  }
  offer('', 'Auto — derive from the connected models')
  for (const alias of [...aliases].sort()) offer(alias, `Alias ${alias}`)
  const sorted = [...models].sort((a, b) => `${a.provider}/${a.model}`.localeCompare(`${b.provider}/${b.model}`))
  for (const model of sorted) offer(`${model.provider}/${model.model}`, `${model.provider} · ${model.model}`)
  // A route that is no longer served stays visible, so opening the form never silently
  // changes what the engine runs on.
  if (current !== '' && !seen.has(current)) offer(current, `${current} — not connected now`)
  return z.union(parts).default('').volatile()
}

/**
 * Turn the four route fields into selects over the models this host actually serves.
 *
 * DSH reads the schema once per settings read, so replacing the field schemas in place is
 * what reaches the form; the initial schema keeps plain strings, which also means a config
 * saved in any earlier session still validates when the plugin mounts.
 */
const EFFORT_FIELD: Record<RouteField, string> = {
  fast: 'fastEffort',
  economy: 'economyEffort',
  reasoning: 'reasoningEffort',
  vision: 'visionEffort',
  decision: 'decisionEffort',
}

function effortSelect(z: ZLike, efforts: string[], current: string): SchemaLike {
  const parts: SchemaLike[] = [z.const('').description('Model default')]
  const seen = new Set<string>([''])
  for (const effort of efforts) {
    if (seen.has(effort)) continue
    seen.add(effort)
    parts.push(z.const(effort).description(effort))
  }
  if (current !== '' && !seen.has(current)) parts.push(z.const(current).description(`${current} — not offered now`))
  return z.union(parts).default('')
}

/** `provider/model` plus an effort becomes the object route the engine reads. */
export function routeWithEffort(value: string, effort: string): string | Record<string, string> {
  const trimmed = effort.trim()
  if (trimmed === '') return value
  const slash = value.indexOf('/')
  if (slash <= 0 || slash === value.length - 1) return value
  return { provider: value.slice(0, slash), model: value.slice(slash + 1), reasoningEffort: trimmed }
}

export function updateGuiChoices(choices: GuiChoices): boolean {
  const z = schema
  const object = root
  if (z === undefined || object === undefined) return false
  const signature = JSON.stringify(choices)
  if (signature === offeredSignature) return false
  offeredSignature = signature
  const images = choices.models.filter(model => model.images === true)
  const efforts = [...new Set(choices.models.flatMap(model => model.efforts ?? []))].sort()
  for (const field of ROUTE_FIELDS) {
    object.dict[EFFORT_FIELD[field]] = effortSelect(z, efforts, choices.currentEfforts?.[field] ?? '')
    // The vision route can only use a model that takes images; without a known image
    // model the full catalog stays offered rather than an empty select.
    const offered = field === 'vision' && images.length > 0 ? images : choices.models
    object.dict[field] = routeSelect(z, offered, choices.aliases ?? [], choices.current?.[field] ?? '')
  }
  return true
}

/**
 * Volatile config fields arrive as stable live references (`{ get() }`), not plain
 * values, so the settings page can change them without reloading the plugin. Read one
 * snapshot of the row's values here.
 */
export function readRowConfig(raw: unknown): Record<string, unknown> {
  const row = record(raw) ?? {}
  const values: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    const live = value as { get?: () => unknown } | undefined
    values[key] = live !== null && typeof live === 'object' && typeof live.get === 'function' ? live.get() : value
  }
  return values
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function nonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/**
 * Map the row's flat, form-friendly config to the engine's nested shape.
 *
 * The settings schema always fills in every flat field, so a row can carry both shapes at
 * once: the form fields and an engine-shaped config someone wrote by hand. Merge them, with
 * the nested values winning — a hand-written `models`/`routing`/`limits` entry states an
 * intent that form defaults must not overwrite.
 */
export function engineConfigFromRow(raw: unknown): Record<string, unknown> {
  const row = record(raw) ?? {}
  const models: Record<string, unknown> = {}
  for (const routeClass of ROUTE_FIELDS) {
    const value = text(row[routeClass])
    if (value !== '') models[routeClass] = routeWithEffort(value, text(row[`${routeClass}Effort`]))
  }
  const limits: Record<string, number> = {}
  const cost = nonNegative(row.maxCostUsdPerTask)
  const calls = nonNegative(row.maxLlmCallsPerTask)
  if (cost !== undefined) limits.maxCostUsdPerTask = cost
  if (calls !== undefined) limits.maxLlmCallsPerTask = Math.round(calls)
  const pricingText = text(row.pricingJson)
  let formPricing: unknown[] = []
  if (pricingText !== '') {
    try {
      const parsed = JSON.parse(pricingText) as unknown
      if (!Array.isArray(parsed)) throw new Error('pricing must be a JSON array')
      formPricing = parsed
    } catch (error) {
      throw new Error(`pricingJson is not valid price cards: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const mode = text(row.mode)
  const aliases = record(row.modelAliases)
  const features = record(row.features)
  const logLevel = text(row.logLevel)
  const mergedLimits = { ...limits, ...record(row.limits) }
  return {
    ...(mode === '' ? {} : { mode }),
    ...(aliases === undefined ? {} : { modelAliases: aliases }),
    ...(features === undefined ? {} : { features }),
    ...(logLevel === '' ? {} : { logLevel }),
    models: { ...models, ...record(row.models) },
    routing: { autoRoute: row.autoRoute !== false, ...record(row.routing) },
    ...(Object.keys(mergedLimits).length === 0 ? {} : { limits: mergedLimits }),
    pricing: Array.isArray(row.pricing) ? row.pricing : formPricing,
  }
}
