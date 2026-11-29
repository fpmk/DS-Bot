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
/** One routed model call that carries the screenshot; the host owns image plumbing. */
export type VisionComplete = (request: {
    prompt: string;
    image: string;
}) => Promise<{
    text: string;
    model?: string;
}>;
