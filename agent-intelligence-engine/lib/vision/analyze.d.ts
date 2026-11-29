import type { VisionComplete, VisionRequest, VisionResult, VisionTarget, VisionViewport } from './types.ts';
/** Strip a fenced block or prose around the JSON object the model returned. */
export declare function extractJson(text: string): unknown;
export declare function buildVisionPrompt(request: Omit<VisionRequest, 'image'>, extra: {
    minConfidence: number;
}): string;
/** Validate one model answer into targets, clamped to the screenshot and sorted by confidence. */
export declare function parseVisionResponse(text: string, viewport: VisionViewport, minConfidence?: number): {
    targets: VisionTarget[];
    error?: string;
};
/**
 * Ask one routed vision model where the target is. Screenshots are only sent when a
 * caller asks, and the answer is validated data, never prose the caller must parse.
 */
export declare function analyzeScreenshot(options: {
    complete: VisionComplete;
    request: VisionRequest;
    minConfidence?: number;
}): Promise<VisionResult>;
