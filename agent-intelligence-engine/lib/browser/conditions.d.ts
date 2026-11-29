import type { Condition, Target } from './types.ts';
export declare function targetFromJson(value: unknown): Target;
/**
 * A condition arrives as data (from a model or a caller), never as code: only url,
 * text and element conditions are representable.
 */
export declare function conditionFromJson(value: unknown): Condition | undefined;
