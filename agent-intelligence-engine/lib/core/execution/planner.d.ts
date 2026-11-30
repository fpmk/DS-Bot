import type { OperationCategory } from '../types.ts';
import type { ExecutionPlan } from './types.ts';
export declare function categoryOf(objective: string): OperationCategory;
/**
 * Turn an objective into an ordered plan without a model call. The templates are
 * deliberately small: phase 6 replaces the testing template with a real test planner.
 */
export declare function planTask(objective: string): ExecutionPlan;
/** The instruction for a decision-model planning call: data only, no prose around it. */
export declare function buildExecutionPlanPrompt(objective: string, maxOperations?: number): string;
/**
 * Read a plan the decision model wrote. Only steps the engine can run without trusting the
 * model are accepted, and a malformed answer means "no plan" rather than a failed task.
 */
export declare function parseExecutionPlan(text: string, objective: string): ExecutionPlan | undefined;
