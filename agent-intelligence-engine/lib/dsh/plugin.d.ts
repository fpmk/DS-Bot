import type { DshContext } from './context.ts';
export declare const name = "agent-intelligence-engine";
export declare const inject: string[];
/**
 * DSH plugin entry. A bad configuration fails activation with a readable message; every
 * runtime failure inside the engine is caught and reported, never allowed to break a turn.
 */
export declare function apply(ctx: DshContext, rawConfig?: unknown): void;
