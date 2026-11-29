const LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };
const CONSOLE_SINK = {
    error: (...args) => console.error(...args),
    warn: (...args) => console.warn(...args),
    info: (...args) => console.info(...args),
    debug: (...args) => console.debug(...args),
};
export class Logger {
    level;
    sink;
    constructor(level = 'info', sink = CONSOLE_SINK) {
        this.level = level;
        this.sink = sink;
    }
    enabled(level) {
        return LEVELS[this.level] >= LEVELS[level];
    }
    error(...args) {
        if (this.enabled('error'))
            this.sink.error(...args);
    }
    warn(...args) {
        if (this.enabled('warn'))
            this.sink.warn(...args);
    }
    info(...args) {
        if (this.enabled('info'))
            this.sink.info(...args);
    }
    debug(...args) {
        if (this.enabled('debug'))
            this.sink.debug(...args);
    }
}
export const SILENT_LOGGER = new Logger('silent');
