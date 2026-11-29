import type { LogLevel } from './types.ts'

const LEVELS: Record<LogLevel, number> = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 }

export interface LogSink {
  error(...args: unknown[]): void
  warn(...args: unknown[]): void
  info(...args: unknown[]): void
  debug(...args: unknown[]): void
}

const CONSOLE_SINK: LogSink = {
  error: (...args) => console.error(...args),
  warn: (...args) => console.warn(...args),
  info: (...args) => console.info(...args),
  debug: (...args) => console.debug(...args),
}

export class Logger {
  readonly level: LogLevel
  private readonly sink: LogSink

  constructor(level: LogLevel = 'info', sink: LogSink = CONSOLE_SINK) {
    this.level = level
    this.sink = sink
  }

  private enabled(level: LogLevel): boolean {
    return LEVELS[this.level] >= LEVELS[level]
  }

  error(...args: unknown[]): void {
    if (this.enabled('error')) this.sink.error(...args)
  }

  warn(...args: unknown[]): void {
    if (this.enabled('warn')) this.sink.warn(...args)
  }

  info(...args: unknown[]): void {
    if (this.enabled('info')) this.sink.info(...args)
  }

  debug(...args: unknown[]): void {
    if (this.enabled('debug')) this.sink.debug(...args)
  }
}

export const SILENT_LOGGER = new Logger('silent')
