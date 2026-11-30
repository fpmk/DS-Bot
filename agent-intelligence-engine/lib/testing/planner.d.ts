import type { Condition, Target } from '../browser/types.ts';
export type TestPlanAction = 'goto' | 'click' | 'type' | 'press' | 'expect';
export interface TestPlanStep {
    action: TestPlanAction;
    description: string;
    url?: string;
    target?: Target;
    text?: string;
    key?: string;
    condition?: Condition;
    timeoutMs?: number;
}
export interface TestPlan {
    version: 1;
    objective: string;
    baseUrl?: string;
    steps: TestPlanStep[];
    source: 'model' | 'template';
}
/**
 * The class UI-test planning runs on. Planning a test is an internal call made inside a
 * turn, so it never inherits the turn's route; `economy` is only for cheap retries.
 */
export declare const TEST_PLAN_ROUTE_CLASS: "fast";
export interface PlannerComplete {
    (request: {
        prompt: string;
        routeClass?: typeof TEST_PLAN_ROUTE_CLASS;
    }): Promise<{
        text: string;
    }>;
}
export declare function buildTestPlanPrompt(options: {
    objective: string;
    baseUrl?: string;
    maxSteps?: number;
}): string;
export declare function parseTestPlan(text: string, options: {
    objective: string;
    baseUrl?: string;
    maxSteps?: number;
}): {
    plan?: TestPlan;
    error?: string;
};
/** A plan that needs no model: open the URL and check it stayed on the page. */
export declare function templatePlan(objective: string, baseUrl?: string): TestPlan;
/** Ask a reasoning model for a plan; fall back to the template and say why. */
export declare function planTest(options: {
    objective: string;
    baseUrl?: string;
    complete?: PlannerComplete;
    maxSteps?: number;
}): Promise<{
    plan: TestPlan;
    usedModel: boolean;
    error?: string;
}>;
