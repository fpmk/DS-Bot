/** Structural types for the Cordis/DSH surface the engine uses. They are intentionally
 * narrow: the engine depends on no `@deepseek-ai/*` package, so it can also be driven by
 * a test double or another host that supplies the same shapes. */
export interface ToolExecContext {
    agent?: {
        id?: string;
        session?: {
            header?: {
                id?: string;
            };
        };
    };
    signal?: {
        throwIfAborted?(): void;
    };
}
export interface ToolOutputDefinition {
    schema: Record<string, unknown>;
    render(args: unknown, value: unknown): Array<{
        type: 'text';
        text: string;
    }>;
}
export interface ToolDefinition {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    /** DSH requires every tool to declare its canonical output and how to render it. */
    output: ToolOutputDefinition;
    execute: (args: Record<string, unknown>, exec: ToolExecContext) => unknown;
}
export interface ToolsService {
    register(definition: ToolDefinition): (() => void) | void;
}
export interface DshLogger {
    warn?(...args: unknown[]): void;
    error?(...args: unknown[]): void;
    info?(...args: unknown[]): void;
    debug?(...args: unknown[]): void;
}
export interface DshContext {
    get(name: string): unknown;
    provide?(name: string, value: unknown): void;
    inject(deps: string[], callback: (ctx: DshContext) => void): unknown;
    effect(callback: () => (() => void) | void, name?: string): unknown;
    on?(event: string, listener: (...args: unknown[]) => void): unknown;
    logger?: DshLogger;
}
