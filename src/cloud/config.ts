export type CloudConfig = { enabled: false; reason: string } | { enabled: true; url: string; key: string };

export function parseCloudConfig(env: { enabled?: string; url?: string; key?: string; allowHosted?: string }, development = false): CloudConfig {
  const disabled = (reason: string): CloudConfig => ({ enabled: false, reason });
  if (env.enabled !== 'true') return disabled('Cloud is disabled. Your workspace works locally.');
  if (!env.url || !env.key) return disabled('Cloud is not configured. Your workspace works locally.');
  try {
    const url = new URL(env.url);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) return disabled('Cloud URL must be a project origin.');
    if (!(development && loopback && ['http:', 'https:'].includes(url.protocol)) && !(env.allowHosted === 'true' && url.protocol === 'https:')) return disabled('Cloud needs an explicitly allowed HTTPS project or a development loopback URL.');
    let publicKey = /^sb_publishable_[A-Za-z0-9_-]+$/.test(env.key);
    if (!publicKey && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(env.key)) {
      const payload = env.key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      publicKey = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='))).role === 'anon';
    }
    if (!publicKey) return disabled('Cloud requires a public publishable or anon key.');
    return { enabled: true, url: url.origin, key: env.key };
  } catch { return disabled('Cloud configuration is invalid.'); }
}

// Account access is a product requirement. Keep the older opt-in parser for
// isolated callers/tests; the runtime defaults configured public auth to enabled.
export function parseAccountCloudConfig(env: { enabled?: string; url?: string; key?: string; allowHosted?: string }, development = false): CloudConfig {
  return parseCloudConfig({ ...env, enabled: env.enabled ?? 'true', allowHosted: env.allowHosted ?? 'true' }, development);
}

export const cloudConfig = parseAccountCloudConfig({
  enabled: process.env.EXPO_PUBLIC_CLOUD_ENABLED,
  url: process.env.EXPO_PUBLIC_SUPABASE_URL,
  key: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  allowHosted: process.env.EXPO_PUBLIC_CLOUD_ALLOW_HOSTED,
}, typeof __DEV__ !== 'undefined' && __DEV__);
