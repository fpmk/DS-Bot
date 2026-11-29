import type { ElementRecord, Snapshot, Target } from './types.ts';
export interface Resolution {
    found?: ElementRecord;
    /** Matching elements when the target is ambiguous. */
    candidates: ElementRecord[];
    reason: string;
}
/**
 * Resolve a target against a snapshot. Ref wins; role+name is exact before partial; a
 * point resolves geometrically. Ambiguity and obstruction are reported, never silently
 * resolved by guessing.
 */
export declare function resolveTarget(snapshot: Snapshot, target: Target): Resolution;
export declare function accessibleSummary(snapshot: Snapshot, limit?: number): string;
