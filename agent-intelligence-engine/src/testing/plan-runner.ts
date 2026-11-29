import { performAction } from '../browser/actions.ts'
import type { ActionFailureClass } from '../browser/actions.ts'
import { verifyCondition } from '../browser/verify.ts'
import type { BrowserDriver } from '../browser/types.ts'
import { TestRunner } from './runner.ts'
import type { TestFailureClass, TestReport, TestStep } from './types.ts'
import type { TestPlan } from './planner.ts'

function applicationOrUncertain(failure: ActionFailureClass): TestFailureClass {
  return failure === 'action' || failure === 'obstructed' ? 'uncertain' : 'application'
}

/** Execute a plan with code-driven assertions, evidence capture and failure classification. */
export async function runTestPlan(options: { plan: TestPlan; driver: BrowserDriver; evidence?: boolean }): Promise<TestReport> {
  const { driver, plan } = options
  const evidence = options.evidence !== false
  const steps: TestStep[] = plan.steps.map((step, index) => ({
    id: `step-${index + 1}`,
    description: step.description,
    run: async () => {
      if (step.action === 'goto') {
        const navigate = (driver as BrowserDriver & { goto?: (url: string) => Promise<void> }).goto
        if (navigate === undefined) return { ok: false, detail: 'this driver cannot navigate' }
        await navigate.call(driver, step.url ?? '')
        return { ok: true, detail: `opened ${step.url ?? ''}` }
      }
      if (step.action === 'expect') {
        const verified = await verifyCondition(
          driver,
          step.condition ?? { kind: 'url', contains: '' },
          step.timeoutMs === undefined ? {} : { timeoutMs: step.timeoutMs },
        )
        return {
          ok: verified.ok,
          detail: verified.detail,
          ...(verified.ok ? {} : { failureClass: 'application' as const }),
        }
      }
      const action = step.action === 'press' ? 'press' : step.action
      const result = await performAction(driver, {
        action,
        ...(step.target === undefined ? {} : { target: step.target }),
        ...(step.text === undefined ? {} : { text: step.text }),
        ...(step.key === undefined ? {} : { key: step.key }),
      }, {
        ...(step.condition === undefined ? {} : { verify: step.condition }),
        ...(step.timeoutMs === undefined ? {} : { timeoutMs: step.timeoutMs }),
      })
      return {
        ok: result.ok,
        detail: result.evidence.detail,
        ...(result.ok ? {} : { failureClass: applicationOrUncertain(result.failure?.class ?? 'action') }),
      }
    },
  }))

  const runner = new TestRunner()
  const report = await runner.run({ objective: plan.objective, steps })
  if (!evidence) return report
  let shots = 0
  for (const result of report.steps) {
    try {
      const shot = await driver.screenshot()
      result.evidence = { screenshot: true, viewport: shot.viewport }
      shots += 1
    } catch {
      // Evidence is best-effort and never changes the verdict.
    }
  }
  return { ...report, evidenceCount: report.evidenceCount + shots }
}
