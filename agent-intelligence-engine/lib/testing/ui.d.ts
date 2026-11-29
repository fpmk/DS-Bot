import type { BrowserDriver, Condition } from '../browser/types.ts';
import type { TestCase, TestReport } from './types.ts';
export interface UiCheck {
    description: string;
    condition: Condition;
    timeoutMs?: number;
}
export interface UiTestOptions {
    objective: string;
    driver: BrowserDriver;
    baseUrl?: string;
    checks: UiCheck[];
    /** Store a screenshot with every check as evidence. */
    evidence?: boolean;
}
/**
 * Planned UI test: navigate, verify each declared condition in code, capture evidence,
 * and classify the first failure. The check list is the plan; a reasoning planner can
 * produce it, but execution never asks a model whether a check passed.
 */
export declare function runUiTest(options: UiTestOptions): Promise<TestReport>;
export type { TestCase };
