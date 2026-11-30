import type { BrowserDriver, Condition, Measurement, Snapshot } from './types.ts';
export interface VerifyOptions {
    timeoutMs?: number;
    pollMs?: number;
    sleep?: (ms: number) => Promise<void>;
}
export interface VerifyResult {
    ok: boolean;
    detail: string;
    snapshot?: Snapshot;
    /** Numbers the condition read, reported whether it held or not. */
    measurements?: Measurement[];
}
interface Evaluation {
    ok: boolean;
    detail: string;
    measurements?: Measurement[];
}
/**
 * One immediate evaluation, without polling.
 *
 * A duration measurement needs exactly this: "is aria-busy true right now", asked in a
 * loop so the elapsed time is the number, not the boolean.
 */
export declare function checkCondition(driver: BrowserDriver, condition: Condition): Promise<Evaluation>;
/** Poll a deterministic condition until it holds or the timeout expires. */
export declare function verifyCondition(driver: BrowserDriver, condition: Condition, options?: VerifyOptions): Promise<VerifyResult>;
export {};
