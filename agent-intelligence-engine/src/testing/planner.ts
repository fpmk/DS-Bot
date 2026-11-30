import { conditionFromJson, targetFromJson } from '../browser/conditions.ts'
import type { Condition, Target } from '../browser/types.ts'
import { extractJson } from '../vision/analyze.ts'

export type TestPlanAction = 'goto' | 'click' | 'type' | 'press' | 'expect'

export interface TestPlanStep {
  action: TestPlanAction
  description: string
  url?: string
  target?: Target
  text?: string
  key?: string
  condition?: Condition
  timeoutMs?: number
}

export interface TestPlan {
  version: 1
  objective: string
  baseUrl?: string
  steps: TestPlanStep[]
  source: 'model' | 'template'
}

/**
 * The class UI-test planning runs on. Planning a test is an internal call made inside a
 * turn, so it never inherits the turn's route; `economy` is only for cheap retries.
 */
export const TEST_PLAN_ROUTE_CLASS = 'fast' as const

export interface PlannerComplete {
  (request: { prompt: string; routeClass?: typeof TEST_PLAN_ROUTE_CLASS }): Promise<{ text: string }>
}

const ACTIONS = new Set<TestPlanAction>(['goto', 'click', 'type', 'press', 'expect'])

export function buildTestPlanPrompt(options: { objective: string; baseUrl?: string; maxSteps?: number }): string {
  return [
    'You plan a browser UI test. Return JSON only, no prose.',
    `Objective: ${options.objective}`,
    ...(options.baseUrl === undefined ? [] : [`Start URL: ${options.baseUrl}`]),
    `At most ${options.maxSteps ?? 12} steps.`,
    'Shape: {"steps":[{"action":"goto","url":"https://…","description":"open the app"},{"action":"click","target":{"role":"button","name":"Submit"},"description":"submit the form"},{"action":"type","target":{"role":"textbox","name":"Email"},"text":"a@b.test","description":"fill the email"},{"action":"press","key":"Enter","description":"confirm"},{"action":"expect","condition":{"kind":"url","contains":"/done"},"description":"the flow finished"}]}',
    'A condition is data: {kind:"url",equals|contains}, {kind:"text",contains,missing?} or {kind:"element",role|name|ref,state:"visible"|"hidden"|"enabled"}.',
    'Use only these actions. Do not invent selectors or scripts.',
  ].join('\n')
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function parseStep(entry: unknown): TestPlanStep | undefined {
  if (entry === null || typeof entry !== 'object') return undefined
  const item = entry as Record<string, unknown>
  const action = text(item.action) as TestPlanAction | undefined
  if (action === undefined || !ACTIONS.has(action)) return undefined
  const description = text(item.description) ?? action
  const timeoutMs = typeof item.timeoutMs === 'number' && Number.isFinite(item.timeoutMs) ? Math.max(0, Math.round(item.timeoutMs)) : undefined
  if (action === 'goto') {
    const url = text(item.url)
    if (url === undefined) return undefined
    return { action, description, url, ...(timeoutMs === undefined ? {} : { timeoutMs }) }
  }
  if (action === 'press') {
    const key = text(item.key)
    return key === undefined ? undefined : { action, description, key }
  }
  if (action === 'expect') {
    const condition = conditionFromJson(item.condition)
    return condition === undefined ? undefined : { action, description, condition, ...(timeoutMs === undefined ? {} : { timeoutMs }) }
  }
  const target = targetFromJson(item.target)
  if (Object.keys(target).length === 0) return undefined
  if (action === 'type') {
    const body = text(item.text)
    return body === undefined ? undefined : { action, description, target, text: body }
  }
  return { action, description, target }
}

export function parseTestPlan(text: string, options: { objective: string; baseUrl?: string; maxSteps?: number }): { plan?: TestPlan; error?: string } {
  const raw = extractJson(text)
  const container = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined
  const list = Array.isArray(raw) ? raw : container?.steps
  if (!Array.isArray(list)) return { error: 'the plan contained no steps list' }
  const steps = list.flatMap(entry => {
    const step = parseStep(entry)
    return step === undefined ? [] : [step]
  }).slice(0, Math.max(1, options.maxSteps ?? 12))
  if (steps.length === 0) return { error: 'no step in the plan was executable' }
  return {
    plan: {
      version: 1,
      objective: options.objective,
      ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
      steps,
      source: 'model',
    },
  }
}

/** A plan that needs no model: open the URL and check it stayed on the page. */
export function templatePlan(objective: string, baseUrl?: string): TestPlan {
  const steps: TestPlanStep[] = []
  if (baseUrl !== undefined) {
    steps.push({ action: 'goto', description: `open ${baseUrl}`, url: baseUrl })
    steps.push({ action: 'expect', description: 'the page kept its path', condition: { kind: 'url', contains: new URL(baseUrl).pathname } })
  }
  return { version: 1, objective, ...(baseUrl === undefined ? {} : { baseUrl }), steps, source: 'template' }
}

/** Ask a reasoning model for a plan; fall back to the template and say why. */
export async function planTest(options: {
  objective: string
  baseUrl?: string
  complete?: PlannerComplete
  maxSteps?: number
}): Promise<{ plan: TestPlan; usedModel: boolean; error?: string }> {
  const fallback = templatePlan(options.objective, options.baseUrl)
  if (options.complete === undefined) {
    return { plan: fallback, usedModel: false, error: 'no planner model was supplied' }
  }
  try {
    const answer = await options.complete({
      routeClass: TEST_PLAN_ROUTE_CLASS,
      prompt: buildTestPlanPrompt({
        objective: options.objective,
        ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
        ...(options.maxSteps === undefined ? {} : { maxSteps: options.maxSteps }),
      }),
    })
    const parsed = parseTestPlan(answer.text, {
      objective: options.objective,
      ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
      ...(options.maxSteps === undefined ? {} : { maxSteps: options.maxSteps }),
    })
    if (parsed.plan !== undefined) return { plan: parsed.plan, usedModel: true }
    return { plan: fallback, usedModel: false, error: parsed.error }
  } catch (error) {
    return { plan: fallback, usedModel: false, error: error instanceof Error ? error.message : String(error) }
  }
}
