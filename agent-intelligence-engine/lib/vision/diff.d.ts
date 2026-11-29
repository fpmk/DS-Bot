import type { VisionBox } from './types.ts';
export interface RgbaImage {
    data: Uint8ClampedArray;
    width: number;
    height: number;
}
export interface DiffOptions {
    /** Largest per-channel difference treated as unchanged (0–255). */
    tolerance?: number;
    ignore?: VisionBox[];
    /** Cell size for region grouping, in pixels. */
    cell?: number;
}
export interface DiffResult {
    changed: boolean;
    ratio: number;
    regions: VisionBox[];
}
/**
 * Compare two decoded screenshots in code. This is the deterministic half of visual
 * change detection: a model is never asked whether two images differ.
 */
export declare function visualDiff(before: RgbaImage, after: RgbaImage, options?: DiffOptions): DiffResult;
