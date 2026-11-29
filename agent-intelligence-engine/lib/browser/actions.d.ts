import type { Resolution } from './resolve.ts';
import type { BrowserDriver, Condition, Target } from './types.ts';
export type ActionFailureClass = 'not-found' | 'ambiguous' | 'obstructed' | 'action' | 'verification';
export interface ActionRequest {
    action: 'click' | 'type' | 'press' | 'scroll';
    target?: Target;
    text?: string;
    submit?: boolean;
    key?: string;
    dy?: number;
}
export interface ActionOptions {
    verify?: Condition;
    timeoutMs?: number;
    /** Extra attempts after the first; a repeat always re-observes first. */
    retries?: number;
    sleep?: (ms: number) => Promise<void>;
}
export interface ActionResult {
    ok: boolean;
    attempts: number;
    resolution?: Resolution;
    evidence: {
        url?: string;
        summary?: string;
        detail: string;
    };
    failure?: {
        class: ActionFailureClass;
        message: string;
    };
}
/**
 * Perform one browser action with DOM-first targeting, scroll-into-view, an obstruction
 * check, post-action verification and a single re-observed retry. A failed click is never
 * repeated blindly: the retry takes a new snapshot and resolves the element again.
 */
export declare function performAction(driver: BrowserDriver, request: ActionRequest, options?: ActionOptions): Promise<ActionResult>;
