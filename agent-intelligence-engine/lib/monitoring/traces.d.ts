export type TraceKind = 'decision' | 'attempt' | 'step' | 'escalation' | 'error' | 'task-start' | 'task-end';
export interface TraceEvent {
    at: string;
    taskId?: string;
    agentId?: string;
    kind: TraceKind;
    name?: string;
    data?: Record<string, unknown>;
}
export interface TraceSummary {
    events: number;
    byKind: Array<{
        kind: TraceKind;
        count: number;
    }>;
    first?: string;
    last?: string;
}
/** A bounded in-memory execution trace. It is rebuildable and never host state. */
export declare class TraceStore {
    private readonly limit;
    private events;
    constructor(limit?: number);
    record(event: Omit<TraceEvent, 'at'> & {
        at?: string;
    }): TraceEvent;
    list(filter?: {
        taskId?: string;
        kind?: TraceKind;
        limit?: number;
    }): TraceEvent[];
    summary(): TraceSummary;
    clear(): void;
}
