import type { BrowserDriver, Condition, Measurement, MeasureSpec, RunDiagnostics } from './types.ts';
/** The whitelists as lookup sets, so a parsed spec can be checked before it runs. */
export declare const STYLE_PROPERTY_SET: ReadonlySet<string>;
export declare const ATTRIBUTE_NAME_SET: ReadonlySet<string>;
/** What a measurement needs from its host besides the driver: a clock, and a check. */
export interface MeasureContext {
    /** One immediate evaluation of a condition, for duration measurements. */
    check?: (condition: Condition) => Promise<{
        ok: boolean;
        detail: string;
    }>;
    /** Milliseconds since the epoch; tests inject a fake clock. */
    clock?: () => number;
    sleep?: (ms: number) => Promise<void>;
    pollMs?: number;
}
/** What the page reported during the run; an empty list when the host cannot say. */
export declare function collectDiagnostics(driver: BrowserDriver): Promise<RunDiagnostics>;
/** The console and network counts a check reports; an error level is only 'error'. */
export declare function diagnosticCounts(diagnostics: RunDiagnostics): {
    consoleErrors: number;
    pageErrors: number;
    failedRequests: number;
};
/**
 * How long a condition holds, or how long it takes to hold.
 *
 * The elapsed milliseconds are reported even when the bound is hit: "aria-busy stayed
 * true for 45.29 s" is the defect, and a boolean alone loses the number that says so.
 */
export declare function measureDuration(condition: Condition, until: 'holds' | 'clears', options: {
    timeoutMs: number;
    check?: MeasureContext['check'];
    clock?: MeasureContext['clock'];
    sleep?: MeasureContext['sleep'];
    pollMs?: number;
}): Promise<Measurement>;
/** Evaluate one declared measurement into numbers. */
export declare function evaluateMeasurement(driver: BrowserDriver, spec: MeasureSpec, context?: MeasureContext): Promise<Measurement>;
/** Evaluate a list of declared measurements, in order. */
export declare function evaluateMeasurements(driver: BrowserDriver, specs: readonly MeasureSpec[], context?: MeasureContext): Promise<Measurement[]>;
