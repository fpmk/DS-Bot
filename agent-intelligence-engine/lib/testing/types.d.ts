export type TestFailureClass = 'application' | 'network' | 'environment' | 'infrastructure' | 'uncertain';
export interface TestStepOutcome {
    ok: boolean;
    detail?: string;
    evidence?: Record<string, unknown>;
    failureClass?: TestFailureClass;
}
export interface TestStep {
    id: string;
    description: string;
    run: () => Promise<TestStepOutcome>;
}
export interface TestCase {
    objective: string;
    steps: TestStep[];
}
export interface TestStepResult extends TestStepOutcome {
    id: string;
    description: string;
    durationMs: number;
}
export interface TestReport {
    version: 1;
    objective: string;
    ok: boolean;
    startedAt: string;
    finishedAt: string;
    durationMs: number;
    steps: TestStepResult[];
    /** Why the run failed, when it did: defect, network, environment or uncertain. */
    classification?: TestFailureClass;
    evidenceCount: number;
}
