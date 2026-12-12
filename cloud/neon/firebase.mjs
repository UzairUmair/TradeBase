const project = 'tradebase-5a52c';
const tokenPattern = /^[\w-]+\.[\w-]+\.[\w-]+$/;

export class FirebaseVerificationError extends Error {
  constructor(status) {
    super(status === 401 ? 'firebase_verification_required' : 'firebase_unavailable');
    this.status = status;
  }
}

function decode(segment) {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export async function verifyFirebaseIdentity(token, apiKey, transport = (url, init) => fetch(url, init)) {
  const unauthorized = () => new FirebaseVerificationError(401);
  if (!apiKey) throw new FirebaseVerificationError(503);
  if (typeof token !== 'string' || token.length > 16384 || !tokenPattern.test(token)) throw unauthorized();

  let header;
  let claims;
  try {
    const [encodedHeader, encodedClaims] = token.split('.');
    header = decode(encodedHeader);
    claims = decode(encodedClaims);
  } catch {
    throw unauthorized();
  }
  const now = Math.floor(Date.now() / 1000);
  const provider = claims?.firebase?.sign_in_provider;
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid
    || claims?.aud !== project || claims.iss !== `https://securetoken.google.com/${project}`
    || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128
    || !Number.isSafeInteger(claims.exp) || claims.exp <= now
    || !Number.isSafeInteger(claims.iat) || claims.iat > now + 30
    || !Number.isSafeInteger(claims.auth_time) || claims.auth_time > claims.iat
    || !['password', 'google.com'].includes(provider)) throw unauthorized();

  // Identity Toolkit verifies the signature against Firebase's current keys.
  // Decoded claims are used only after the live response matches the subject.
  let account;
  try {
    const response = await transport(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ idToken: token }),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      if ([400, 401, 403].includes(response.status)) throw unauthorized();
      throw new FirebaseVerificationError(503);
    }
    const result = await response.json();
    if (Array.isArray(result.users) && result.users.length === 1) [account] = result.users;
  } catch (error) {
    if (error instanceof FirebaseVerificationError) throw error;
    throw new FirebaseVerificationError(503);
  }
  const validSince = Number(account?.validSince);
  if (account?.localId !== claims.sub || account.disabled === true
    || !Number.isSafeInteger(validSince) || validSince < 0 || claims.auth_time < validSince
    || !Array.isArray(account.providerUserInfo)
    || !account.providerUserInfo.some(entry => entry?.providerId === provider)
    || claims.exp <= Math.floor(Date.now() / 1000)) throw unauthorized();

  const createdAt = Number(account.createdAt);
  return {
    subject: claims.sub,
    expiresAt: new Date(claims.exp * 1000),
    createdAt: Number.isSafeInteger(createdAt) && createdAt > 0 && createdAt <= Date.now() ? createdAt : null,
  };
}
