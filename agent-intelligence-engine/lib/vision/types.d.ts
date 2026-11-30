export interface VisionViewport {
    width: number;
    height: number;
    dpr: number;
    scrollX: number;
    scrollY: number;
}
export interface VisionBox {
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface VisionTarget {
    target: string;
    elementType: string;
    location: {
        x: number;
        y: number;
    };
    bbox?: VisionBox;
    confidence: number;
    interaction: 'click' | 'type' | 'hover' | 'scroll' | 'none';
    expectedResult?: string;
    alternatives: Array<{
        target: string;
        confidence: number;
        location: {
            x: number;
            y: number;
        };
    }>;
}
export interface VisionRequest {
    image: string;
    target?: string;
    viewport: VisionViewport;
    hints?: string[];
}
export interface VisionResult {
    targets: VisionTarget[];
    model?: string;
    raw?: string;
    error?: string;
}
/**
 * What a vision call is for. Locating and analysing are internal calls on `fast`;
 * re-checking a target that was already found is a cheap confirmation on `economy`.
 * A turn's own route is never used for either.
 */
export type VisionPurpose = 'locate' | 'analyze' | 'recheck';
export type VisionRouteClass = 'fast' | 'economy';
/** One routed model call that carries the screenshot; the host owns image plumbing. */
export type VisionComplete = (request: {
    prompt: string;
    image: string;
    /**
     * The class this call must run on. `analyzeScreenshot` always sends it; it stays optional
     * only so an existing caller that routes its own vision calls still compiles.
     */
    routeClass?: VisionRouteClass;
}) => Promise<{
    text: string;
    model?: string;
}>;
