import type { RouteClass, RouteTarget } from '../types.ts';
import type { CapabilityIndex } from './capabilities.ts';
export type DerivedRoutes = Partial<Record<RouteClass, RouteTarget>>;
/**
 * Derive a usable route per class from the models the host actually serves, so the
 * engine works without a hand-written model map. Only capabilities the adapter
 * advertises are used; nothing about availability or price is assumed.
 */
export declare function deriveRoutes(index: CapabilityIndex): DerivedRoutes;
