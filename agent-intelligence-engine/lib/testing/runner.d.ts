import type { ModelCallRecord } from '../core/types.ts';
import type { TestCase, TestFailureClass, TestReport } from './types.ts';
/** Deterministic first pass; a caller can supply a smarter classifier for uncertain cases. */
export declare function classifyTestFailure(error: unknown, supplied?: TestFailureClass): TestFailureClass;
/** Runs a test case step by step and stops at the first failure with a classified report. */
export declare class TestRunner {
    private readonly classify;
    constructor(options?: {
        classify?: (error: unknown) => TestFailureClass;
    });
    run(testCase: TestCase): Promise<TestReport>;
}
/**
 * Attach what the run spent in model calls.
 *
 * The runner itself makes no model call, so the caller that owns the phone (planning, a
 * vision locate) hands the calls in and gets the same report back with the measured
 * accounting on it. Wall time defaults to the run's own duration.
 */
export declare function withModelAccounting(report: TestReport, calls: ModelCallRecord[], options?: {
    wallMs?: number;
}): TestReport;
