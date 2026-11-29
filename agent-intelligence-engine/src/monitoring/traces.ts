export type TraceKind = 'decision' | 'attempt' | 'step' | 'escalation' | 'error' | 'task-start' | 'task-end'

export interface TraceEvent {
  at: string
  taskId?: string
  agentId?: string
  kind: TraceKind
  name?: string
  data?: Record<string, unknown>
}

export interface TraceSummary {
  events: number
  byKind: Array<{ kind: TraceKind; count: number }>
  first?: string
  last?: string
}

/** A bounded in-memory execution trace. It is rebuildable and never host state. */
export class TraceStore {
  private readonly limit: number
  private events: TraceEvent[] = []

  constructor(limit = 1_000) {
    this.limit = Math.max(1, limit)
  }

  record(event: Omit<TraceEvent, 'at'> & { at?: string }): TraceEvent {
    const stored: TraceEvent = { at: event.at ?? new Date().toISOString(), ...event }
    this.events.push(stored)
    if (this.events.length > this.limit) this.events.splice(0, this.events.length - this.limit)
    return stored
  }

  list(filter: { taskId?: string; kind?: TraceKind; limit?: number } = {}): TraceEvent[] {
    const rows = this.events.filter(event => (filter.taskId === undefined || event.taskId === filter.taskId)
      && (filter.kind === undefined || event.kind === filter.kind))
    return rows.slice(-Math.max(1, filter.limit ?? 100))
  }

  summary(): TraceSummary {
    const counts = new Map<TraceKind, number>()
    for (const event of this.events) counts.set(event.kind, (counts.get(event.kind) ?? 0) + 1)
    return {
      events: this.events.length,
      byKind: [...counts.entries()].map(([kind, count]) => ({ kind, count })),
      ...(this.events[0] === undefined ? {} : { first: this.events[0].at }),
      ...(this.events.at(-1) === undefined ? {} : { last: this.events.at(-1)?.at }),
    }
  }

  clear(): void {
    this.events = []
  }
}
