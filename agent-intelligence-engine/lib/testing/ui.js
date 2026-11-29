import { verifyCondition } from "../browser/verify.js";
import { TestRunner } from "./runner.js";
/**
 * Planned UI test: navigate, verify each declared condition in code, capture evidence,
 * and classify the first failure. The check list is the plan; a reasoning planner can
 * produce it, but execution never asks a model whether a check passed.
 */
export async function runUiTest(options) {
    const { driver } = options;
    const steps = [];
    if (options.baseUrl !== undefined) {
        steps.push({
            id: 'navigate',
            description: `open ${options.baseUrl}`,
            run: async () => {
                const navigate = driver.goto;
                if (navigate === undefined)
                    return { ok: false, detail: 'this driver cannot navigate' };
                await navigate.call(driver, options.baseUrl);
                return { ok: true, detail: 'navigation completed' };
            },
        });
    }
    for (const [index, check] of options.checks.entries()) {
        steps.push({
            id: `check-${index + 1}`,
            description: check.description,
            run: async () => {
                const verified = await verifyCondition(driver, check.condition, check.timeoutMs === undefined ? {} : { timeoutMs: check.timeoutMs });
                let evidence;
                if (options.evidence === true) {
                    try {
                        const shot = await driver.screenshot();
                        evidence = { screenshot: true, viewport: shot.viewport, detail: verified.detail };
                    }
                    catch {
                        evidence = { screenshot: false, detail: verified.detail };
                    }
                }
                return {
                    ok: verified.ok,
                    detail: verified.detail,
                    ...(evidence === undefined ? {} : { evidence }),
                    ...(verified.ok ? {} : { failureClass: 'application' }),
                };
            },
        });
    }
    return new TestRunner().run({ objective: options.objective, steps });
}
