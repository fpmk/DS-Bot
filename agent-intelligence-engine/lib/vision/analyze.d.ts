import type { VisionComplete, VisionPurpose, VisionRequest, VisionResult, VisionRouteClass, VisionTarget, VisionViewport } from './types.ts';
/**
 * The class each internal vision call runs on, whatever the turn was routed to. It is
 * exported so callers and tests share one mapping instead of repeating the literals.
 */
export declare const VISION_ROUTE_CLASS: Readonly<Record<VisionPurpose, VisionRouteClass>>;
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
    /** What this call is for; it decides the route class. Defaults to locating. */
    purpose?: VisionPurpose;
}): Promise<VisionResult>;
