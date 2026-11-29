export class AieError extends Error {
    code;
    constructor(code, message, options) {
        super(message, options);
        this.name = 'AieError';
        this.code = code;
    }
}
export function describeError(error) {
    if (error instanceof Error)
        return error.message;
    return String(error);
}
