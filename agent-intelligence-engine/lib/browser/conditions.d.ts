import type { Condition, MeasureSpec, Target } from './types.ts';
export declare function targetFromJson(value: unknown): Target;
/**
 * A measurement arrives as data too: every field is a whitelisted name or a number, so a
 * model cannot smuggle code into the page through it.
 */
export declare function measureSpecFromJson(value: unknown): MeasureSpec | undefined;
/**
 * A condition arrives as data (from a model or a caller), never as code: only the
 * declared kinds are representable, and every field is a whitelisted name, a string or a
 * number.
 */
export declare function conditionFromJson(value: unknown): Condition | undefined;
