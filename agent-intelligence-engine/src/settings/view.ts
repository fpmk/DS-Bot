import type { AieConfig } from '../core/config.ts'
import type { RouteField } from '../dsh/config-schema.ts'
import type { ModelInfo } from '../core/router/capabilities.ts'

export interface SettingsChoices {
  /** Known provider/model routes to offer as choices for a class. */
  models: ModelInfo[]
}

const CLASSES = [
  ['fastRoute', 'fast', 'Fast route', 'Simple commands, navigation and DOM work'],
  ['economyRoute', 'economy', 'Economy route', 'Cheap bulk or extraction work'],
  ['reasoningRoute', 'reasoning', 'Reasoning route', 'Planning, debugging, recovery and test analysis'],
  ['visionRoute', 'vision', 'Vision route', 'Screenshots and visual recognition; must accept images'],
  ['decisionRoute', 'decision', 'Decision route', 'Planning a task before execution; instruction following over speed'],
] as const

function routeValue(config: AieConfig, routeClass: RouteField): string {
  const value = config.models[routeClass]
  if (value === undefined) return ''
  return typeof value === 'string' ? value : `${value.provider}/${value.model}`
}

function routeOptions(config: AieConfig, choices: SettingsChoices, routeClass: RouteField) {
  // DS Bot allows at most eight options; keep Auto, the current value and as many
  // connected models as fit.
  const options = [{ label: 'Auto — derive from the served models', value: '' }]
  const seen = new Set([''])
  const current = routeValue(config, routeClass)
  if (current !== '') {
    seen.add(current)
    options.push({ label: current, value: current })
  }
  for (const model of choices.models) {
    if (options.length >= 8) break
    const value = `${model.provider}/${model.model}`
    if (seen.has(value)) continue
    seen.add(value)
    options.push({ label: `${model.provider} · ${model.model}`, value })
  }
  return options
}

/**
 * The settings card a Bot renders with `show_view`. Everything is a declarative
 * component from DS Bot's fixed catalogue — no HTML, no scripts — and the submitted
 * inputs come back to the Bot, which applies them with `aie_config`.
 */
export function buildSettingsView(config: AieConfig, choices: SettingsChoices): Record<string, unknown> {
  const children: Array<Record<string, unknown>> = [
    {
      type: 'text',
      text: 'Changes apply to the running engine and are saved for the next start. Routes left on **Auto** are derived from the models DS Bot is connected to.',
    },
    {
      type: 'choice',
      id: 'mode',
      label: 'Mode',
      value: config.mode,
      options: [
        { label: 'Passive — tools only', value: 'passive' },
        { label: 'Assisted — routes turns', value: 'assisted' },
        { label: 'Managed — engine-owned tasks', value: 'managed' },
      ],
    },
    { type: 'toggle', id: 'autoRoute', label: 'Route turns automatically (outside passive)', value: config.routing.autoRoute },
  ]
  for (const [id, routeClass, label, caption] of CLASSES) {
    children.push({
      type: 'choice',
      id,
      label,
      value: routeValue(config, routeClass),
      options: routeOptions(config, choices, routeClass),
    })
    children.push({ type: 'text', text: caption, tone: 'muted' })
  }
  children.push({
    type: 'number',
    id: 'maxCost',
    label: 'Cost budget per task (USD, 0 = none)',
    value: config.limits.maxCostUsdPerTask ?? 0,
    min: 0,
    step: 0.01,
  })
  children.push({
    type: 'number',
    id: 'maxCalls',
    label: 'LLM calls per task (0 = none)',
    value: config.limits.maxLlmCallsPerTask ?? 0,
    min: 0,
    step: 1,
  })
  children.push({ type: 'submit', id: 'save', label: 'Save settings' })
  return { type: 'stack', children }
}

/** How the Bot turns the submitted inputs into an `aie_config` call. */
export const SETTINGS_MAPPING: Record<string, string> = {
  mode: 'aie_config.mode',
  autoRoute: 'aie_config.autoRoute',
  fastRoute: 'aie_config.models.fast ("" = auto)',
  economyRoute: 'aie_config.models.economy ("" = auto)',
  reasoningRoute: 'aie_config.models.reasoning ("" = auto)',
  visionRoute: 'aie_config.models.vision ("" = auto)',
  decisionRoute: 'aie_config.models.decision ("" = auto)',
  maxCost: 'aie_config.limits.maxCostUsdPerTask',
  maxCalls: 'aie_config.limits.maxLlmCallsPerTask',
}

export function settingsViewPayload(config: AieConfig, choices: SettingsChoices): Record<string, unknown> {
  return {
    instructions: [
      'Render this with show_view and await_reply true: call show_view with exactly { title, view } below.',
      'When the user submits, read answers[0].values.inputs (choice/toggle/number ids) and answers[0].values.fields for form fields,',
      'then call aie_config once with the mapped settings and persist: true, so the choice survives a restart. Empty route values mean Auto. Do not ask again after saving.',
    ].join(' '),
    show_view: { title: 'Agent Intelligence Engine', view: buildSettingsView(config, choices) },
    mapping: SETTINGS_MAPPING,
  }
}
