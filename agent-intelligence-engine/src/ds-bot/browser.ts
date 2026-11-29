import { performAction } from '../browser/actions.ts'
import { openPlaywrightSession } from '../browser/playwright.ts'
import type { PlaywrightSession } from '../browser/playwright.ts'
import { accessibleSummary } from '../browser/resolve.ts'
import type { Condition, Target } from '../browser/types.ts'
import { runUiTest } from '../testing/ui.ts'
import { verifyCondition } from '../browser/verify.ts'
import type { DshContext } from '../dsh/context.ts'

export const BROWSER_PROVIDER_ID = 'aie:browser'
export const BROWSER_TOOL_PREFIX = 'aie_browser_'

export interface BrowserProviderOpenOptions {
  botId: string
  profileDir: string
  headless: boolean
  executablePath?: string
  connect?: (botId: string) => Promise<string>
  authorize?: (action: Record<string, unknown>) => Promise<void> | undefined
}

interface ToolEnv {
  session: PlaywrightSession
  botId: string
  signal?: { throwIfAborted?(): void }
}

interface BrowserToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  needsBrowser: true
  execute: (args: Record<string, unknown>, env: ToolEnv) => Promise<unknown> | unknown
}

function textArg(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function numberArg(args: Record<string, unknown>, key: string): number | undefined {
  return typeof args[key] === 'number' && Number.isFinite(args[key]) ? (args[key] as number) : undefined
}

function targetFrom(args: Record<string, unknown>): Target {
  const target: Target = {}
  for (const key of ['ref', 'role', 'name', 'text'] as const) {
    const value = textArg(args, key)
    if (value !== undefined) target[key] = value
  }
  const x = numberArg(args, 'x')
  const y = numberArg(args, 'y')
  if (x !== undefined && y !== undefined) {
    target.x = x
    target.y = y
  }
  return target
}

/** A condition is data so a model can request it; arbitrary code never crosses the tool boundary. */
export function conditionFrom(value: unknown): Condition | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const condition = value as Record<string, unknown>
  if (condition.kind === 'url') {
    const equals = textArg(condition, 'equals')
    const contains = textArg(condition, 'contains')
    return equals === undefined && contains === undefined ? undefined : { kind: 'url', ...(equals === undefined ? {} : { equals }), ...(contains === undefined ? {} : { contains }) }
  }
  if (condition.kind === 'text') {
    const contains = textArg(condition, 'contains')
    return contains === undefined ? undefined : { kind: 'text', contains, ...(condition.missing === true ? { missing: true } : {}) }
  }
  if (condition.kind === 'element') {
    const state = condition.state === 'hidden' || condition.state === 'enabled' ? condition.state : 'visible'
    return { kind: 'element', target: targetFrom(condition), state }
  }
  return undefined
}

function summarize(snapshot: Awaited<ReturnType<PlaywrightSession['snapshot']>>): Record<string, unknown> {
  return {
    url: snapshot.url,
    title: snapshot.title,
    viewport: snapshot.viewport,
    dialogs: snapshot.dialogs,
    elements: snapshot.elements.slice(0, 80).map(element => ({
      ref: element.ref,
      role: element.role,
      name: element.name,
      bbox: element.bbox,
      inViewport: element.inViewport,
      enabled: element.enabled,
      ...(element.obstructedBy === undefined ? {} : { obstructedBy: element.obstructedBy }),
    })),
    more: Math.max(0, snapshot.elements.length - 80),
    summary: accessibleSummary(snapshot),
  }
}

export const TOOLS: BrowserToolDefinition[] = [
  {
    name: 'aie_browser_open',
    description: 'Open a URL in the Bot browser and return a structured snapshot of the page.',
    parameters: { type: 'object', properties: { url: { type: 'string', description: 'The URL to open.' } }, required: ['url'], additionalProperties: false },
    needsBrowser: true,
    execute: async (args, env) => {
      const url = textArg(args, 'url')
      if (url === undefined) return JSON.stringify({ error: 'url is required' })
      await env.session.goto(url)
      return JSON.stringify(await env.session.snapshot().then(summarize))
    },
  },
  {
    name: 'aie_browser_snapshot',
    description: 'Return a structured snapshot of the current page: elements with refs, roles, names, boxes, visibility and obstruction.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    needsBrowser: true,
    execute: async (_args, env) => JSON.stringify(summarize(await env.session.snapshot())),
  },
  {
    name: 'aie_browser_act',
    description: 'Perform one verified browser action through the intelligence layer: DOM-first targeting, scroll into view, obstruction check, post-action verification and one re-observed retry.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['click', 'type', 'press', 'scroll'] },
        ref: { type: 'string', description: 'Element ref from the latest snapshot.' },
        role: { type: 'string', description: 'Element role, used with name.' },
        name: { type: 'string', description: 'Accessible name or visible text.' },
        text: { type: 'string', description: 'Text to type, for action=type.' },
        key: { type: 'string', description: 'Key to press, for action=press.' },
        submit: { type: 'boolean', description: 'Submit after typing (presses Enter).' },
        x: { type: 'number', description: 'Point click X, in CSS pixels from the viewport.' },
        y: { type: 'number', description: 'Point click Y, in CSS pixels from the viewport.' },
        expect: { type: 'object', description: 'Condition to verify after the action: {kind:"url"|"text"|"element", ...}.' },
        timeoutMs: { type: 'integer', minimum: 0, maximum: 30000 },
        retries: { type: 'integer', minimum: 0, maximum: 3 },
      },
      required: ['action'],
      additionalProperties: false,
    },
    needsBrowser: true,
    execute: async (args, env) => {
      const action = textArg(args, 'action')
      if (action !== 'click' && action !== 'type' && action !== 'press' && action !== 'scroll') {
        return JSON.stringify({ ok: false, error: 'action must be click, type, press or scroll' })
      }
      const condition = conditionFrom(args.expect)
      const target = targetFrom(args)
      const text = textArg(args, 'text')
      const key = textArg(args, 'key')
      const result = await performAction(env.session, {
        action,
        ...(Object.keys(target).length === 0 ? {} : { target }),
        ...(text === undefined ? {} : { text }),
        ...(args.submit === true ? { submit: true } : {}),
        ...(key === undefined ? {} : { key }),
      }, {
        ...(condition === undefined ? {} : { verify: condition }),
        ...(numberArg(args, 'timeoutMs') === undefined ? {} : { timeoutMs: numberArg(args, 'timeoutMs') }),
        ...(numberArg(args, 'retries') === undefined ? {} : { retries: numberArg(args, 'retries') }),
      })
      return JSON.stringify({
        ...result,
        resolution: result.resolution === undefined
          ? undefined
          : { reason: result.resolution.reason, candidates: result.resolution.candidates.map(candidate => candidate.ref) },
      })
    },
  },
  {
    name: 'aie_browser_test',
    description: 'Run a planned UI test in this browser: navigate, verify each declared condition in code, capture evidence and classify the first failure.',
    parameters: {
      type: 'object',
      properties: {
        objective: { type: 'string' },
        baseUrl: { type: 'string', description: 'Open this URL before the checks.' },
        checks: {
          type: 'array',
          description: 'Checks to verify: {description, condition:{kind:"url"|"text"|"element",...}, timeoutMs?}.',
          items: { type: 'object' },
        },
        evidence: { type: 'boolean', description: 'Capture a screenshot per check (default true).' },
      },
      required: ['objective', 'checks'],
      additionalProperties: false,
    },
    needsBrowser: true,
    execute: async (args, env) => {
      const objective = textArg(args, 'objective')
      if (objective === undefined) return JSON.stringify({ ok: false, error: 'objective is required' })
      const checks = Array.isArray(args.checks)
        ? args.checks.flatMap(entry => {
            const item = entry as Record<string, unknown>
            const condition = conditionFrom(item.condition)
            if (condition === undefined) return []
            return [{
              description: typeof item.description === 'string' ? item.description : 'check',
              condition,
              ...(numberArg(item, 'timeoutMs') === undefined ? {} : { timeoutMs: numberArg(item, 'timeoutMs') }),
            }]
          })
        : []
      const report = await runUiTest({
        objective,
        driver: env.session,
        ...(textArg(args, 'baseUrl') === undefined ? {} : { baseUrl: textArg(args, 'baseUrl') }),
        checks,
        evidence: args.evidence !== false,
      })
      return JSON.stringify(report)
    },
  },
  {
    name: 'aie_browser_wait',
    description: 'Wait for a deterministic page condition (url, text, element state) with a bounded timeout.',
    parameters: {
      type: 'object',
      properties: {
        condition: { type: 'object', description: '{kind:"url"|"text"|"element", ...}.' },
        timeoutMs: { type: 'integer', minimum: 0, maximum: 30000 },
      },
      required: ['condition'],
      additionalProperties: false,
    },
    needsBrowser: true,
    execute: async (args, env) => {
      const condition = conditionFrom(args.condition)
      if (condition === undefined) return JSON.stringify({ ok: false, error: 'a supported condition is required' })
      const timeoutMs = numberArg(args, 'timeoutMs')
      const result = await verifyCondition(env.session, condition, timeoutMs === undefined ? {} : { timeoutMs })
      return JSON.stringify({ ok: result.ok, detail: result.detail })
    },
  },
  {
    name: 'aie_browser_shot',
    description: 'Capture a screenshot with its exact viewport, DPR and scroll offsets, so coordinates can be tied to pixels.',
    parameters: { type: 'object', properties: { fullPage: { type: 'boolean' } }, additionalProperties: false },
    needsBrowser: true,
    execute: async (args, env) => {
      const shot = await env.session.screenshot(args.fullPage === true ? { fullPage: true } : {})
      return { text: `Screenshot ${shot.viewport.width}x${shot.viewport.height} @${shot.viewport.dpr} dpr, scroll ${shot.viewport.scrollX},${shot.viewport.scrollY}`, image: shot.data }
    },
  },
]

export async function openSession(options: BrowserProviderOpenOptions): Promise<PlaywrightSession> {
  return openPlaywrightSession({
    botId: options.botId,
    profileDir: options.profileDir,
    headless: options.headless,
    ...(options.executablePath === undefined ? {} : { executablePath: options.executablePath }),
    ...(options.connect === undefined ? {} : { connect: options.connect }),
    ...(options.authorize === undefined ? {} : { authorize: options.authorize }),
  })
}

export function browserProviderSpec(): Record<string, unknown> {
  return {
    id: BROWSER_PROVIDER_ID,
    name: 'Agent Intelligence Engine Browser',
    description: 'DOM-first browser interaction with structured snapshots, verified actions, coordinate pointing and one re-observed retry.',
    category: 'browser',
    supportsGrants: true,
    controlsPane: true,
    toolPrefixes: TOOLS.map(tool => tool.name),
    locales: {
      zh: {
        name: 'Agent Intelligence Engine 浏览器',
        description: 'DOM 优先的浏览器交互：结构化快照、动作后校验、坐标点击与重新观察后的一次重试。',
      },
    },
    toolDefs: TOOLS,
    openSession,
  }
}

/** Register the browser provider when DS Bot serves the browser slot. */
export function registerBrowserProvider(ctx: DshContext): (() => void) | undefined {
  const service = ctx.get('dsBotBrowser') as { registerProvider?: (spec: unknown) => (() => void) | undefined } | undefined
  if (service?.registerProvider === undefined) return undefined
  const dispose = service.registerProvider(browserProviderSpec())
  return typeof dispose === 'function' ? dispose : () => {}
}
