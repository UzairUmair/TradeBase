export type OAuthPKCE = {
  callback: string;
  createProof: () => Promise<{ verifier: string; challenge: string }>;
  open: (url: string, callback: string) => Promise<{ type: string; url?: string }>;
};

// Configuration is deployment-owned. Raw equality prevents URL normalization from
// silently widening the callback boundary. Custom schemes require an empty host.
export function oauthCallback(callback?: string, allowlist?: string, development = false): string | null {
  if (!callback || !allowlist?.split(',').includes(callback)) return null;
  try {
    const url = new URL(callback);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    const custom = url.protocol === 'tradebase:' && !url.host;
    if (url.href !== callback || url.username || url.password || url.search || url.hash ||
      !['/auth-callback', '/cloud/oauth'].includes(url.pathname) ||
      !(custom || url.protocol === 'https:' || (development && loopback && url.protocol === 'http:'))) return null;
    return callback;
  } catch { return null; }
}

export function oauthCode(callback: string, returned: string): string {
  const prefix = `${callback}?code=`;
  if (!returned.startsWith(prefix)) throw new Error('Use the configured Google callback URL.');
  const code = returned.slice(prefix.length);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(code)) throw new Error('Use the configured Google callback URL.');
  return code;
}

// Open only our exact generated authorize URL, never caller-chosen navigation.
// No browser-return correlation is needed: the original runtime owns the proof.
export function validateGoogleAuthorizeUrl(url: string, project: string, callback: string): void {
  const prefix = `${project}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(callback)}&code_challenge=`;
  if (!url.startsWith(prefix) || !/^[A-Za-z0-9_-]{43}&code_challenge_method=s256$/.test(url.slice(prefix.length))) throw new Error('Google sign-in browser URL is invalid.');
}

export async function openGoogleBrowserUrl(url: string, project: string, callback: string, open: (url: string) => Promise<unknown>): Promise<boolean> {
  validateGoogleAuthorizeUrl(url, project, callback);
  try { await open(url); return true; }
  catch { return false; } // Popup blocking must not consume/cancel the app's proof.
}
