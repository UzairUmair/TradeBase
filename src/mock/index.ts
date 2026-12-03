import type { Dataset, ID } from '@/types';
import { CITY_ID, citySpec } from './fixtures/city';
import { simulate } from './fixtures/engine';
import { withOps } from './fixtures/ops';
import { cityStaff, royalStaff } from './fixtures/people';
import { ROYAL_ID, royalSpec } from './fixtures/royal';

/** Two complete sample businesses, generated deterministically from raw facts only. */
export const seedDatasets: Record<ID, Dataset> = {
  [ROYAL_ID]: withOps(simulate(royalSpec), royalStaff),
  [CITY_ID]: withOps(simulate(citySpec), cityStaff),
};

export const businessIds: ID[] = [ROYAL_ID, CITY_ID];

export { createEmptyDataset } from './fixtures/shared';
export * from './selectors';
