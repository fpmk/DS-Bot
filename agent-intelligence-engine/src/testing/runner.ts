import type { ModelCallRecord, TaskAccounting } from '../core/types.ts'
import type { TestCase, TestFailureClass, TestReport, TestStepResult } from './types.ts'

const NETWORK = /net::err|dns|econn|enotfound|socket|network|failed to fetch|connection (refused|reset)/i
const ENVIRONMENT = /executable doesn't exist|browser (not found|closed)|launch|permission denied|enoent/i
const INFRA = /timeout|timed out|deadline|aborted/i
const APPLICATION = /assert|expected|condition|mismatch|not visible|disappeared/i

/** Deterministic first pass; a caller can supply a smarter classifier for uncertain cases. */
export function classifyTestFailure(error: unknown, supplied?: TestFailureClass): TestFailureClass {
  if (supplied !== undefined) return supplied
  const message = error instanceof Error ? error.message : String(error)
  if (NETWORK.test(message)) return 'network'
  if (ENVIRONMENT.test(message)) return 'environment'
  if (APPLICATION.test(message)) return 'application'
  if (INFRA.test(message)) return 'infrastructure'
  return 'uncertain'
}

/** Runs a test case step by step and stops at the first failure with a classified report. */
export class TestRunner {
  private readonly classify: (error: unknown) => TestFailureClass

  constructor(options: { classify?: (error: unknown) => TestFailureClass } = {}) {
    this.classify = options.classify ?? (error => classifyTestFailure(error))
  }

  async run(testCase: TestCase): Promise<TestReport> {
    const started = Date.now()
    const results: TestStepResult[] = []
    let failure: TestFailureClass | undefined

    for (const step of testCase.steps) {
      const stepStarted = Date.now()
      try {
        const outcome = await step.run()
        results.push({
          id: step.id,
          description: step.description,
          durationMs: Date.now() - stepStarted,
          ...outcome,
          ...(outcome.ok ? {} : { failureClass: classifyTestFailure(outcome.detail, outcome.failureClass) }),
        })
        if (!outcome.ok) {
          failure = results.at(-1)?.failureClass
          break
        }
      } catch (error) {
        const failureClass = this.classify(error)
        results.push({
          id: step.id,
          description: step.description,
          durationMs: Date.now() - stepStarted,
          ok: false,
          detail: error instanceof Error ? error.message : String(error),
          failureClass,
        })
        failure = failureClass
        break
      }
    }

    const finished = Date.now()
    return {
      version: 1,
      objective: testCase.objective,
      ok: failure === undefined,
      startedAt: new Date(started).toISOString(),
      finishedAt: new Date(finished).toISOString(),
      durationMs: finished - started,
      steps: results,
      ...(failure === undefined ? {} : { classification: failure }),
      evidenceCount: results.filter(result => result.evidence !== undefined).length,
    }
  }
}

/**
 * Attach what the run spent in model calls.
 *
 * The runner itself makes no model call, so the caller that owns the phone (planning, a
 * vision locate) hands the calls in and gets the same report back with the measured
 * accounting on it. Wall time defaults to the run's own duration.
 */
export function withModelAccounting(
  report: TestReport,
  calls: ModelCallRecord[],
  options: { wallMs?: number } = {},
): TestReport {
  const accounting: TaskAccounting = {
    taskId: report.objective,
    wallMs: options.wallMs ?? report.durationMs,
    modelCalls: calls.length,
    routes: calls,
  }
  return { ...report, accounting }
}
