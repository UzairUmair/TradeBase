// Read-only provider preflight: no users created, email sent or token logged.
try { process.loadEnvFile('.env.local'); } catch { /* CI may supply environment. */ }
const key = process.env.EXPO_PUBLIC_FIREBASE_API_KEY;
const project = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
if (!key || project !== 'tradebase-5a52c') throw new Error('Expected Firebase configuration is missing.');
const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=${encodeURIComponent(key)}`, {
  method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ providerId: 'google.com', continueUri: 'http://127.0.0.1:8083/auth-callback', authFlowType: 'CODE_FLOW', oauthScope: 'openid email profile' }),
});
const result = await response.json();
let destination = null;
if (response.ok && typeof result.authUri === 'string') {
  const url = new URL(result.authUri);
  destination = { origin: url.origin, path: url.pathname, responseType: url.searchParams.get('response_type'), redirect: url.searchParams.get('redirect_uri') };
}
console.log(JSON.stringify({ status: response.status, googleEnabled: result.providerId === 'google.com', sessionProofReturned: typeof result.sessionId === 'string', destination }, null, 2));
if (!response.ok) process.exitCode = 1;
