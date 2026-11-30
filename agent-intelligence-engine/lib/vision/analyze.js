const INTERACTIONS = new Set(['click', 'type', 'hover', 'scroll', 'none']);
/**
 * The class each internal vision call runs on, whatever the turn was routed to. It is
 * exported so callers and tests share one mapping instead of repeating the literals.
 */
export const VISION_ROUTE_CLASS = Object.freeze({
    'locate': 'fast',
    'analyze': 'fast',
    'recheck': 'economy',
});
function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}
function number(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function record(value) {
    return value !== null && typeof value === 'object' ? value : undefined;
}
/** Strip a fenced block or prose around the JSON object the model returned. */
export function extractJson(text) {
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
    const body = (fenced?.[1] ?? text).trim();
    try {
        return JSON.parse(body);
    }
    catch {
        const start = body.indexOf('{');
        const end = body.lastIndexOf('}');
        if (start >= 0 && end > start) {
            try {
                return JSON.parse(body.slice(start, end + 1));
            }
            catch {
                return undefined;
            }
        }
        return undefined;
    }
}
export function buildVisionPrompt(request, extra) {
    const lines = [
        'You locate interface elements in a screenshot.',
        `The screenshot is ${request.viewport.width}x${request.viewport.height} CSS pixels at ${request.viewport.dpr} dpr, scrolled to ${request.viewport.scrollX},${request.viewport.scrollY}.`,
        'Coordinates are CSS pixels from the screenshot top-left.',
        request.target === undefined ? 'Find the interactive elements a user would act on.' : `Find the element for: ${request.target}`,
        ...(request.hints ?? []).map(hint => `Hint: ${hint}`),
        'Answer with JSON only, no prose:',
        '{"targets":[{"target":"visible label","elementType":"button|input|link|menu|icon|other","location":{"x":0,"y":0},"bbox":{"x":0,"y":0,"width":0,"height":0},"confidence":0.0,"interaction":"click|type|hover|scroll|none","expectedResult":"what should happen"}]}',
        `Keep only targets at or above confidence ${extra.minConfidence}.`,
    ];
    return lines.join('\n');
}
/** Validate one model answer into targets, clamped to the screenshot and sorted by confidence. */
export function parseVisionResponse(text, viewport, minConfidence = 0.4) {
    const parsed = extractJson(text);
    const container = record(parsed);
    const list = Array.isArray(parsed) ? parsed : container?.targets;
    if (!Array.isArray(list))
        return { targets: [], error: 'the answer contained no target list' };
    const targets = [];
    for (const entry of list) {
        const item = record(entry);
        const location = record(item?.location);
        const x = number(location?.x);
        const y = number(location?.y);
        const confidence = number(item?.confidence) ?? 0;
        if (x === undefined || y === undefined || confidence < minConfidence)
            continue;
        const target = typeof item?.target === 'string' ? item.target : '';
        if (target === '')
            continue;
        const box = record(item?.bbox);
        const interaction = typeof item?.interaction === 'string' && INTERACTIONS.has(item.interaction)
            ? item.interaction
            : 'click';
        const alternatives = Array.isArray(item?.alternatives)
            ? item.alternatives.flatMap(alternative => {
                const alt = record(alternative);
                const altLocation = record(alt?.location);
                const altX = number(altLocation?.x);
                const altY = number(altLocation?.y);
                if (typeof alt?.target !== 'string' || altX === undefined || altY === undefined)
                    return [];
                return [{ target: alt.target, confidence: number(alt.confidence) ?? 0, location: { x: altX, y: altY } }];
            })
            : [];
        targets.push({
            target,
            elementType: typeof item?.elementType === 'string' ? item.elementType : 'other',
            location: {
                x: clamp(Math.round(x), 0, Math.max(0, viewport.width - 1)),
                y: clamp(Math.round(y), 0, Math.max(0, viewport.height - 1)),
            },
            ...(box !== undefined && number(box.width) !== undefined && number(box.height) !== undefined
                ? { bbox: { x: Math.round(number(box.x) ?? x), y: Math.round(number(box.y) ?? y), width: Math.round(number(box.width) ?? 0), height: Math.round(number(box.height) ?? 0) } }
                : {}),
            confidence: clamp(confidence, 0, 1),
            interaction,
            ...(typeof item?.expectedResult === 'string' ? { expectedResult: item.expectedResult } : {}),
            alternatives,
        });
    }
    targets.sort((a, b) => b.confidence - a.confidence);
    return targets.length === 0 ? { targets, error: 'no target passed the confidence threshold' } : { targets };
}
/**
 * Ask one routed vision model where the target is. Screenshots are only sent when a
 * caller asks, and the answer is validated data, never prose the caller must parse.
 */
export async function analyzeScreenshot(options) {
    const minConfidence = options.minConfidence ?? 0.4;
    const purpose = options.purpose ?? 'locate';
    const prompt = buildVisionPrompt(options.request, { minConfidence });
    try {
        const answer = await options.complete({
            prompt,
            image: options.request.image,
            routeClass: VISION_ROUTE_CLASS[purpose],
        });
        const parsed = parseVisionResponse(answer.text, options.request.viewport, minConfidence);
        return {
            targets: parsed.targets,
            ...(answer.model === undefined ? {} : { model: answer.model }),
            raw: answer.text,
            ...(parsed.error === undefined ? {} : { error: parsed.error }),
        };
    }
    catch (error) {
        return { targets: [], error: error instanceof Error ? error.message : String(error) };
    }
}
