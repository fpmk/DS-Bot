import type { OperationCategory } from '../types.ts'
import type { ExecutionPlan, PlanOperation } from './types.ts'

const VERIFY_WORDS = /\b(verify|confirm|check that|assert|test|validate)\b/i
const REPORT_WORDS = /\b(report|summari[sz]e|conclude|recommend)\b/i

let sequence = 0

function operation(partial: Omit<PlanOperation, 'id'> & { id?: string }): PlanOperation {
  sequence += 1
  return { id: partial.id ?? `op-${sequence}`, ...partial }
}

const CATEGORY_HINT: Array<{ category: OperationCategory; test: RegExp }> = [
  { category: 'testing', test: /\b(test|qa|regression)\b/i },
  { category: 'debugging', test: /\b(debug|bug|error|fails?|broken|why)\b/i },
  { category: 'planning', test: /\b(plan|design|strategy|break down)\b/i },
  { category: 'verification', test: VERIFY_WORDS },
]

export function categoryOf(objective: string): OperationCategory {
  return CATEGORY_HINT.find(entry => entry.test.test(objective))?.category ?? 'chat'
}

/**
 * Turn an objective into an ordered plan without a model call. The templates are
 * deliberately small: phase 6 replaces the testing template with a real test planner.
 */
export function planTask(objective: string): ExecutionPlan {
  const text = objective.trim()
  if (text === '') {
    return { version: 1, objective: text, operations: [] }
  }
  const category = categoryOf(text)
  const operations: PlanOperation[] = [
    operation({
      kind: 'llm',
      description: 'answer the objective',
      category,
      prompt: text,
    }),
  ]
  if (VERIFY_WORDS.test(text)) {
    operations.push(operation({
      kind: 'assert',
      description: 'the answer is non-empty',
      check: state => {
        const first = state.texts[operations[0]?.id ?? '']
        return first === undefined || first.trim() !== ''
          ? { ok: true }
          : { ok: false, detail: 'the model returned no text to verify' }
      },
    }))
  }
  if (REPORT_WORDS.test(text)) {
    operations.push(operation({
      kind: 'llm',
      description: 'summarise the result',
      category: 'verification',
      prompt: `Summarise this objective and what was done, in two sentences: ${text}`,
    }))
  }
  return { version: 1, objective: text, operations }
}

const PLAN_KINDS = new Set(['llm', 'wait'])
const MAX_MODEL_OPERATIONS = 8

/** The instruction for a decision-model planning call: data only, no prose around it. */
export function buildExecutionPlanPrompt(objective: string, maxOperations = MAX_MODEL_OPERATIONS): string {
  return [
    'You plan a short task as a JSON list of steps. Return JSON only, no prose:',
    '{"operations":[{"kind":"llm","description":"...","prompt":"..."}|{"kind":"wait","description":"...","waitMs":100}]}',
    'Rules: use only "llm" and "wait"; each llm prompt must stand alone; between 1 and '
      + `${maxOperations} steps; never invent tools, URLs or data.`,
    `Objective: ${objective.trim()}`,
  ].join('\n')
}

/**
 * Read a plan the decision model wrote. Only steps the engine can run without trusting the
 * model are accepted, and a malformed answer means "no plan" rather than a failed task.
 */
export function parseExecutionPlan(text: string, objective: string): ExecutionPlan | undefined {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return undefined
  }
  const list = (parsed as { operations?: unknown } | null)?.operations
  if (!Array.isArray(list)) return undefined
  const operations: PlanOperation[] = []
  for (const raw of list.slice(0, MAX_MODEL_OPERATIONS)) {
    const item = raw as Record<string, unknown> | null
    const kind = typeof item?.kind === 'string' ? item.kind : ''
    if (!PLAN_KINDS.has(kind)) continue
    const description = typeof item?.description === 'string' && item.description.trim() !== ''
      ? item.description.trim()
      : 'step'
    if (kind === 'llm') {
      const prompt = typeof item?.prompt === 'string' ? item.prompt.trim() : ''
      if (prompt === '') continue
      operations.push(operation({ kind: 'llm', description, prompt }))
      continue
    }
    const waitMs = typeof item?.waitMs === 'number' && Number.isFinite(item.waitMs)
      ? Math.min(10_000, Math.max(0, Math.round(item.waitMs)))
      : 100
    operations.push(operation({ kind: 'wait', description, waitMs }))
  }
  return operations.length === 0 ? undefined : { version: 1, objective: objective.trim(), operations }
}
