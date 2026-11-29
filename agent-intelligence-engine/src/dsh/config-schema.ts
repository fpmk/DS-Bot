// The GUI settings surface. DSH exposes a plugin's Config schema fields marked
// `.volatile()` as an editable settings form keyed by the row id, so the client page
// below reads and writes exactly these fields. Extraction is dynamic: on a host
// without schemastery the plugin still runs, it just shows no settings form.
interface SchemaLike {
  volatile(): SchemaLike
  default(value: unknown): SchemaLike
}

interface ZLike {
  object(shape: Record<string, SchemaLike>): SchemaLike
  union(items: SchemaLike[]): SchemaLike
  const(value: string): SchemaLike
  boolean(): SchemaLike
  number(): SchemaLike
  string(): SchemaLike
}

export const ROW_ID = 'agent-intelligence-engine'

export const GUI_FIELDS = ['mode', 'autoRoute', 'fast', 'economy', 'reasoning', 'vision', 'maxCostUsdPerTask', 'maxLlmCallsPerTask', 'pricingJson'] as const

let Config: SchemaLike | undefined
try {
  const z = (await import('@deepseek-ai/schemastery')).default as unknown as ZLike
  Config = z.object({
    mode: z.union([z.const('passive'), z.const('assisted'), z.const('managed')]).default('passive').volatile(),
    autoRoute: z.boolean().default(true).volatile(),
    fast: z.string().default('').volatile(),
    economy: z.string().default('').volatile(),
    reasoning: z.string().default('').volatile(),
    vision: z.string().default('').volatile(),
    maxCostUsdPerTask: z.number().default(0).volatile(),
    maxLlmCallsPerTask: z.number().default(0).volatile(),
    pricingJson: z.string().default('').volatile(),
  })
} catch {
  // No settings schema on this host; the engine works from its own config file instead.
}
export { Config }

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
 * Map the row's flat, form-friendly config to the engine's nested shape. A row that
 * already carries the nested shape (an older hand-written config or a test) passes
 * through unchanged.
 */
export function engineConfigFromRow(raw: unknown): Record<string, unknown> {
  const row = record(raw) ?? {}
  if (row.models !== undefined || row.routing !== undefined || row.limits !== undefined || row.pricing !== undefined) {
    return row
  }
  const models: Record<string, string> = {}
  for (const routeClass of ['fast', 'economy', 'reasoning', 'vision'] as const) {
    const value = text(row[routeClass])
    if (value !== '') models[routeClass] = value
  }
  const limits: Record<string, number> = {}
  const cost = nonNegative(row.maxCostUsdPerTask)
  const calls = nonNegative(row.maxLlmCallsPerTask)
  if (cost !== undefined) limits.maxCostUsdPerTask = cost
  if (calls !== undefined) limits.maxLlmCallsPerTask = Math.round(calls)
  const pricingText = text(row.pricingJson)
  let pricing: unknown[] = []
  if (pricingText !== '') {
    try {
      const parsed = JSON.parse(pricingText) as unknown
      if (!Array.isArray(parsed)) throw new Error('pricing must be a JSON array')
      pricing = parsed
    } catch (error) {
      throw new Error(`pricingJson is not valid price cards: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const mode = text(row.mode)
  return {
    ...(mode === '' ? {} : { mode }),
    models,
    routing: { autoRoute: row.autoRoute !== false },
    ...(Object.keys(limits).length === 0 ? {} : { limits }),
    pricing,
  }
}
