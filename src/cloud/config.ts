export type CloudConfig = { enabled: false; reason: string } | { enabled: true; url: string; key: string; workerUrl?: string };

type CloudEnvironment = { enabled?: string; url?: string; key?: string; allowHosted?: string; workerUrl?: string };

// This identifier is already persisted in account SQLite, backup ownership and
// secure device proofs. The Worker changes the network destination, not that scope.
const TRADEBASE_ACCOUNT_ORIGIN = 'https://rkwkthhdjbxkmypsvbic.supabase.co';

export function cloudApiOrigin(config: Pick<Extract<CloudConfig, { enabled: true }>, 'url' | 'workerUrl'>): string {
  return config.workerUrl ?? config.url;
}

export function parseCloudConfig(env: CloudEnvironment, development = false): CloudConfig {
  const disabled = (reason: string): CloudConfig => ({ enabled: false, reason });
  if (env.enabled !== 'true') return disabled('Cloud is disabled. Your workspace works locally.');
  const endpoint = env.workerUrl ?? env.url;
  if (!endpoint || (!env.workerUrl && !env.key)) return disabled('Cloud is not configured. Your workspace works locally.');
  try {
    const url = new URL(endpoint);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) return disabled('Cloud URL must be a project origin.');
    if (!(development && loopback && ['http:', 'https:'].includes(url.protocol)) && !(env.allowHosted === 'true' && url.protocol === 'https:')) return disabled('Cloud needs an explicitly allowed HTTPS project or a development loopback URL.');
    if (env.workerUrl !== undefined) return { enabled: true, url: TRADEBASE_ACCOUNT_ORIGIN, workerUrl: url.origin, key: 'tradebase-worker' };
    const key = env.key!;
    let publicKey = /^sb_publishable_[A-Za-z0-9_-]+$/.test(key);
    if (!publicKey && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) {
      const payload = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      publicKey = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='))).role === 'anon';
    }
    if (!publicKey) return disabled('Cloud requires a public publishable or anon key.');
    return { enabled: true, url: url.origin, key };
  } catch { return disabled('Cloud configuration is invalid.'); }
}

// Account access is a product requirement. Keep the older opt-in parser for
// isolated callers/tests; the runtime defaults configured public auth to enabled.
export function parseAccountCloudConfig(env: CloudEnvironment, development = false): CloudConfig {
  return parseCloudConfig({ ...env, enabled: env.enabled ?? 'true', allowHosted: env.allowHosted ?? 'true' }, development);
}

type WorkerEnvironment = Pick<CloudEnvironment, 'enabled' | 'allowHosted' | 'workerUrl'>;

/** Application builds require the Worker. The account origin remains a
 * local namespace for pre-cutover workspace and device state. */
export function parseWorkerCloudConfig(env: WorkerEnvironment, development = false): CloudConfig {
  const { enabled, allowHosted, workerUrl } = env;
  if (enabled === 'false') return { enabled: false, reason: 'Cloud is disabled. Your workspace works locally.' };
  if (!workerUrl) return { enabled: false, reason: 'The TradeBase cloud endpoint is not configured.' };
  const config = parseAccountCloudConfig({ enabled, allowHosted, workerUrl }, development);
  if (config.enabled) {
    const host = new URL(cloudApiOrigin(config)).hostname.replace(/\.$/, '');
    if (host === 'supabase.co' || host.endsWith('.supabase.co')) {
      return { enabled: false, reason: 'The TradeBase cloud endpoint must be a Worker.' };
    }
  }
  return config;
}

export const cloudConfig = parseWorkerCloudConfig({
  enabled: process.env.EXPO_PUBLIC_CLOUD_ENABLED,
  workerUrl: process.env.EXPO_PUBLIC_TRADEBASE_WORKER_URL || undefined,
  allowHosted: process.env.EXPO_PUBLIC_CLOUD_ALLOW_HOSTED,
}, typeof __DEV__ !== 'undefined' && __DEV__);
