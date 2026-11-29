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
