import type { Condition, Target } from './types.ts'

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

export function targetFromJson(value: unknown): Target {
  const item = record(value)
  if (item === undefined) return {}
  const target: Target = {}
  for (const key of ['ref', 'role', 'name', 'text'] as const) {
    const found = text(item[key])
    if (found !== undefined) target[key] = found
  }
  if (typeof item.x === 'number' && typeof item.y === 'number') {
    target.x = item.x
    target.y = item.y
  }
  return target
}

/**
 * A condition arrives as data (from a model or a caller), never as code: only url,
 * text and element conditions are representable.
 */
export function conditionFromJson(value: unknown): Condition | undefined {
  const condition = record(value)
  if (condition === undefined) return undefined
  if (condition.kind === 'url') {
    const equals = text(condition.equals)
    const contains = text(condition.contains)
    return equals === undefined && contains === undefined ? undefined : { kind: 'url', ...(equals === undefined ? {} : { equals }), ...(contains === undefined ? {} : { contains }) }
  }
  if (condition.kind === 'text') {
    const contains = text(condition.contains)
    return contains === undefined ? undefined : { kind: 'text', contains, ...(condition.missing === true ? { missing: true } : {}) }
  }
  if (condition.kind === 'element') {
    const state = condition.state === 'hidden' || condition.state === 'enabled' ? condition.state : 'visible'
    return { kind: 'element', target: targetFromJson(value), state }
  }
  return undefined
}
