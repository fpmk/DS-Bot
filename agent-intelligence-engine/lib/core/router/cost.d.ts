import type { PricingCard, Usage } from '../types.ts';
/**
 * Estimate one attempt's cost from a configured price list. Returns undefined when the
 * route has no card: the engine never invents a price, it reports the gap instead.
 */
export declare function estimateCost(card: PricingCard | undefined, usage: Usage): number | undefined;
export declare class RateTable {
    private readonly cards;
    constructor(cards?: PricingCard[]);
    private static key;
    get size(): number;
    find(provider: string, model: string): PricingCard | undefined;
    estimate(provider: string, model: string, usage: Usage): {
        usd?: number;
        card?: PricingCard;
    };
}
