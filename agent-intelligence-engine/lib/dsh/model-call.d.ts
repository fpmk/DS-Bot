import type { ExecutionHost } from '../core/execution/index.ts';
/**
 * Turn the host's model service into the engine's `complete` hook: one routed call,
 * text collected from deltas, usage from the usage chunk. Errors become thrown failures
 * so the execution engine can classify and retry them.
 */
export declare function createModelCall(llm: unknown): ExecutionHost['complete'] | undefined;
