import type { AgentIntelligence } from '../core/service.ts';
import type { VisionComplete } from '../vision/types.ts';
/**
 * Build the vision hook from DSH itself: the screenshot is admitted to the attachment
 * store, then one routed model call carries it as an image block. Returns undefined when
 * the host lacks either service, so hybrid vision simply stays off instead of half-working.
 */
export declare function createAttachmentVision(options: {
    llm: unknown;
    attachments: unknown;
    engine: AgentIntelligence;
}): VisionComplete | undefined;
