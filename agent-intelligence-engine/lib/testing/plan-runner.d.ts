import type { BrowserDriver } from '../browser/types.ts';
import type { TestReport } from './types.ts';
import type { TestPlan } from './planner.ts';
/** Execute a plan with code-driven assertions, evidence capture and failure classification. */
export declare function runTestPlan(options: {
    plan: TestPlan;
    driver: BrowserDriver;
    evidence?: boolean;
}): Promise<TestReport>;
