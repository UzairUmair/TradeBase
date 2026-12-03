import data from './brand.json';

/**
 * Single source of truth for the product's identity: display name, wordmark
 * split, tagline, logo geometry and app-icon assets.
 *
 * Rebranding = edit `brand.json` (and re-run `node scripts/generate-brand-assets.mjs`
 * for the PNGs). Screens, translations (`{{appName}}`), `app.config.ts` and the
 * `Logo` components all read from here — never hardcode the name elsewhere.
 */
export const brand = data;
export type Brand = typeof data;
