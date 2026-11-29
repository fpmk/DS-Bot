import type { BrowserDriver, Condition, Snapshot } from './types.ts';
export interface VerifyOptions {
    timeoutMs?: number;
    pollMs?: number;
    sleep?: (ms: number) => Promise<void>;
}
export interface VerifyResult {
    ok: boolean;
    detail: string;
    snapshot?: Snapshot;
}
/** Poll a deterministic condition until it holds or the timeout expires. */
export declare function verifyCondition(driver: BrowserDriver, condition: Condition, options?: VerifyOptions): Promise<VerifyResult>;
