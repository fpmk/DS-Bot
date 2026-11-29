import { buildVisionPrompt, parseVisionResponse } from "../vision/analyze.js";
/**
 * Locate one textual target from a screenshot through the vision model. Coordinates are
 * tied to the captured viewport, which travels with the answer.
 */
export async function locateWithVision(driver, target, complete) {
    const shot = await driver.screenshot();
    const answer = await complete({
        prompt: buildVisionPrompt({ viewport: shot.viewport, target }, { minConfidence: 0.3 }),
        image: shot.data,
    });
    const parsed = parseVisionResponse(answer.text, shot.viewport, 0.3);
    const best = parsed.targets[0];
    if (best === undefined)
        return undefined;
    return { ...best, screenshot: shot.viewport };
}
