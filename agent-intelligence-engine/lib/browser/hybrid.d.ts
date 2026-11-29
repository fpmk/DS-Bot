import type { VisionComplete, VisionTarget } from '../vision/types.ts';
import type { BrowserDriver } from './types.ts';
export interface VisionLocation extends VisionTarget {
    screenshot: {
        width: number;
        height: number;
        dpr: number;
        scrollX: number;
        scrollY: number;
    };
}
/**
 * Locate one textual target from a screenshot through the vision model. Coordinates are
 * tied to the captured viewport, which travels with the answer.
 */
export declare function locateWithVision(driver: BrowserDriver, target: string, complete: VisionComplete): Promise<VisionLocation | undefined>;
