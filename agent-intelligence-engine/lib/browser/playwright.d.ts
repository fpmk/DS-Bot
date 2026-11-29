import type { BrowserDriver } from './types.ts';
export interface PlaywrightSession extends BrowserDriver {
    goto(url: string): Promise<void>;
    close(): Promise<void>;
    authorize?: (action: Record<string, unknown>) => Promise<void> | undefined;
}
export interface PlaywrightOpenOptions {
    botId: string;
    profileDir: string;
    headless?: boolean;
    executablePath?: string;
    connect?: (botId: string) => Promise<string>;
    authorize?: (action: Record<string, unknown>) => Promise<void> | undefined;
}
export declare function openPlaywrightSession(options: PlaywrightOpenOptions): Promise<PlaywrightSession>;
