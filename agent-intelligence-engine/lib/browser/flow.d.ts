import type { BrowserDriver, Condition, Measurement, MeasureSpec, RunDiagnostics, Screenshot, Target } from './types.ts';
export type FlowAction = 'click' | 'type' | 'press' | 'scroll';
export type FlowStep = {
    op: 'open';
    url: string;
} | {
    op: 'act';
    action: FlowAction;
    target?: Target;
    text?: string;
    key?: string;
    submit?: boolean;
    dy?: number;
} | {
    op: 'wait';
    condition: Condition;
    timeoutMs?: number;
} | {
    op: 'assert';
    condition: Condition;
    measurements?: MeasureSpec[];
    timeoutMs?: number;
} | {
    op: 'shot';
    fullPage?: boolean;
} | {
    op: 'viewport';
    width: number;
    height: number;
};
export interface FlowStepResult {
    index: number;
    op: FlowStep['op'];
    ok: boolean;
    detail: string;
    durationMs: number;
    skipped?: true;
    measurements?: Measurement[];
    screenshot?: Screenshot;
}
export interface FlowReport {
    ok: boolean;
    durationMs: number;
    steps: FlowStepResult[];
    diagnostics: RunDiagnostics;
}
export interface RunFlowOptions {
    /** Milliseconds since the epoch; tests inject a fake clock. */
    clock?: () => number;
    sleep?: (ms: number) => Promise<void>;
    pollMs?: number;
    /** Default bound for wait/assert when a step does not name one. */
    timeoutMs?: number;
    /** Keep going after a failing step instead of skipping the rest. */
    continueOnFailure?: boolean;
}
/**
 * A flow step is parsed from data only: every action, target, condition and measurement
 * comes from the same declarations the plain checks use, so a flow never carries script.
 */
export declare function flowStepFromJson(value: unknown): FlowStep | undefined;
/** Parse a list of steps; an unparseable step fails the whole flow rather than half-running. */
export declare function flowFromJson(value: unknown): FlowStep[] | undefined;
/**
 * Run a declared flow in one call: open, act, wait, assert, screenshot, viewport.
 *
 * The steps run in order in the one session, so a QA script is a single tool call instead
 * of a conversation. The first failure stops the run by default — after a broken step the
 * rest would report on a page that never got there — and the report keeps the console and
 * failed requests the page produced while it ran.
 */
export declare function runFlow(driver: BrowserDriver, steps: readonly FlowStep[], options?: RunFlowOptions): Promise<FlowReport>;
