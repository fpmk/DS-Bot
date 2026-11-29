import type { LogLevel } from './types.ts';
export interface LogSink {
    error(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    info(...args: unknown[]): void;
    debug(...args: unknown[]): void;
}
export declare class Logger {
    readonly level: LogLevel;
    private readonly sink;
    constructor(level?: LogLevel, sink?: LogSink);
    private enabled;
    error(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    info(...args: unknown[]): void;
    debug(...args: unknown[]): void;
}
export declare const SILENT_LOGGER: Logger;
