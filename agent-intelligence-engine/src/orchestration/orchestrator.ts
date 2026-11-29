import type { ExecutionReport } from '../core/execution/types.ts'

export interface SubTask {
  id: string
  objective: string
  /** Optional per-task cost budget in USD. */
  maxCostUsd?: number
}

export interface TaskOutcome {
  id: string
  ok: boolean
  report?: ExecutionReport
  error?: string
  durationMs: number
}

export interface OrchestrationReport {
  version: 1
  ok: boolean
  startedAt: string
  finishedAt: string
  durationMs: number
  concurrency: number
  results: TaskOutcome[]
  succeeded: number
  failed: number
  costUsd: number
  llmCalls: number
}

export interface OrchestratorOptions {
  concurrency?: number
  /** One isolated execution per task; the orchestrator never shares a mutable engine. */
  execute: (task: SubTask) => Promise<ExecutionReport>
}

/**
 * Runs independent subtasks with bounded concurrency and isolated failures: one task
 * failing never cancels another, and the result aggregates what each one cost.
 */
export class TaskOrchestrator {
  private readonly options: OrchestratorOptions

  constructor(options: OrchestratorOptions) {
    this.options = options
  }

  async run(tasks: SubTask[]): Promise<OrchestrationReport> {
    const started = Date.now()
    const concurrency = Math.max(1, Math.min(32, this.options.concurrency ?? 2))
    const outcomes: Array<TaskOutcome | undefined> = Array.from({ length: tasks.length })
    let next = 0

    const worker = async (): Promise<void> => {
      for (;;) {
        const index = next
        next += 1
        const task = tasks[index]
        if (task === undefined) return
        const taskStarted = Date.now()
        try {
          const report = await this.options.execute(task)
          const overBudget = task.maxCostUsd !== undefined && report.costUsd > task.maxCostUsd
          outcomes[index] = {
            id: task.id,
            ok: report.ok && !overBudget,
            report,
            ...(overBudget ? { error: `cost ${report.costUsd} exceeded the task budget ${task.maxCostUsd}` } : {}),
            durationMs: Date.now() - taskStarted,
          }
        } catch (error) {
          outcomes[index] = {
            id: task.id,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
            durationMs: Date.now() - taskStarted,
          }
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, tasks.length)) }, worker))
    const finished = Date.now()
    const results = outcomes.filter((outcome): outcome is TaskOutcome => outcome !== undefined)
    return {
      version: 1,
      ok: results.length === tasks.length && results.every(outcome => outcome.ok),
      startedAt: new Date(started).toISOString(),
      finishedAt: new Date(finished).toISOString(),
      durationMs: finished - started,
      concurrency,
      results,
      succeeded: results.filter(outcome => outcome.ok).length,
      failed: results.filter(outcome => !outcome.ok).length,
      costUsd: Math.round(results.reduce((sum, outcome) => sum + (outcome.report?.costUsd ?? 0), 0) * 1e6) / 1e6,
      llmCalls: results.reduce((sum, outcome) => sum + (outcome.report?.llmCalls ?? 0), 0),
    }
  }
}
