import type { PricingCard, Usage } from '../types.ts'

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

/**
 * Estimate one attempt's cost from a configured price list. Returns undefined when the
 * route has no card: the engine never invents a price, it reports the gap instead.
 */
export function estimateCost(card: PricingCard | undefined, usage: Usage): number | undefined {
  if (card === undefined) return undefined
  const input = usage.inputTokens ?? 0
  const cached = usage.cachedInputTokens ?? 0
  const output = usage.outputTokens ?? 0
  if (input === 0 && cached === 0 && output === 0) return undefined
  const freshInput = Math.max(0, input - cached)
  const cachedRate = card.cachedInputPerMillion ?? card.inputPerMillion
  const total = (freshInput * card.inputPerMillion + cached * cachedRate + output * card.outputPerMillion) / 1_000_000
  return round6(total)
}

export class RateTable {
  private readonly cards = new Map<string, PricingCard>()

  constructor(cards: PricingCard[] = []) {
    for (const card of cards) this.cards.set(RateTable.key(card.provider, card.model), card)
  }

  private static key(provider: string, model: string): string {
    return `${provider}\u0000${model}`
  }

  get size(): number {
    return this.cards.size
  }

  find(provider: string, model: string): PricingCard | undefined {
    return this.cards.get(RateTable.key(provider, model))
  }

  estimate(provider: string, model: string, usage: Usage): { usd?: number; card?: PricingCard } {
    const card = this.find(provider, model)
    const usd = estimateCost(card, usage)
    return { ...(card === undefined ? {} : { card }), ...(usd === undefined ? {} : { usd }) }
  }
}
