/**
 * Pure selectors over a `Dataset`. Every derived figure in the app — totals, balances, stock,
 * statuses, report numbers — comes from here, so the screens agree with each other by construction.
 * Heavy selectors are memoised per dataset object identity.
 */
export * from './select/labels';
export * from './select/periods';
export * from './select/documents';
export * from './select/parties';
export * from './select/inventory';
export * from './select/accounts';
export * from './select/sales';
export * from './select/metrics';
export * from './select/reports';
export * from './select/feeds';
export { WALK_IN_LABEL } from './select/core';
