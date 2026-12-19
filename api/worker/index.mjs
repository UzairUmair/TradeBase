import { neon } from '@neondatabase/serverless';
import { FirebaseVerificationError, verifyFirebaseIdentity } from '../neon/firebase.mjs';
import { handleFiles } from './files.mjs';

const workerToken = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const invoiceTemplates = new Set([
  'corporate_blue','modern_minimal','emerald_sidebar','editorial_serif','graphite_ledger',
  'swiss_coral','copper_boutique','soft_indigo','urdu_english','olive_compact',
]);
const hex = bytes => [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
const hashToken = async token => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));

class RequestError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

async function readObject(request, limit) {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json'
      || Number(request.headers.get('content-length')) > limit || !request.body) {
    throw new RequestError(400, 'invalid_request');
  }
  const reader = request.body.getReader();
  let size = 0;
  let raw = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new RequestError(413, 'body_limit');
      raw += decoder.decode(value, { stream: true });
    }
    const body = JSON.parse(raw + decoder.decode());
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, 'invalid_request');
  } finally {
    reader.releaseLock();
  }
}

function database(env, variable) {
  const connection = env[variable] || env.DATABASE_URL;
  if (!connection) throw new RequestError(503, 'database_unavailable');
  return neon(connection, { fetchOptions: { signal: AbortSignal.timeout(20000) } });
}

function makeAccess(env, hash) {
  return {
    async invoke(operation, args = {}) {
      const sql = database(env, 'RUNTIME_DATABASE_URL');
      const [row] = await sql`select tradebase_api.invoke_worker_rpc(decode(${hash}, 'hex'), ${operation}, ${JSON.stringify(args)}::jsonb) as result`;
      return row.result;
    },
    async invoiceTemplateDefault({ businessId, templateId = null, revision = null, operationId = null }) {
      const sql = database(env, 'RUNTIME_DATABASE_URL');
      const [row] = await sql`select tradebase_api.invoice_template_default(decode(${hash}, 'hex'),
        ${businessId}::uuid, ${templateId}::text, ${revision}::integer, ${operationId}::uuid) as result`;
      return row.result;
    },
    async recoverySnapshot({ businessId, registrationId, requestId, snapshotId, cursor, limit }) {
      const sql = database(env, 'RUNTIME_DATABASE_URL');
      const [row] = await sql`select tradebase_api.read_recovery_snapshot(decode(${hash}, 'hex'),
        ${businessId}::uuid, ${registrationId}::uuid, ${requestId}::uuid, ${snapshotId}::uuid,
        ${cursor}::text, ${limit}::integer) as result`;
      return row.result;
    },
    async previewRecoveredBillingDevice({ businessId, snapshotId }) {
      const sql = database(env, 'RUNTIME_DATABASE_URL');
      const [row] = await sql`select tradebase_api.preview_recovered_billing_device(decode(${hash}, 'hex'),
        ${businessId}::uuid, ${snapshotId}::uuid) as result`;
      return row.result;
    },
    async replaceRecoveredBillingDevice({ businessId, deviceId, snapshotId, expectedGeneration, expectedFrontier, confirmedPreviousDevice }) {
      // Only a session-checking runtime wrapper may verify snapshot delivery and
      // the live frontier atomically. Never fall back to owner credentials.
      if (!env.RUNTIME_DATABASE_URL) throw new RequestError(503, 'service_unavailable');
      const sql = database(env, 'RUNTIME_DATABASE_URL');
      const [row] = await sql`select tradebase_api.replace_recovered_billing_device(decode(${hash}, 'hex'),
        ${businessId}::uuid, ${deviceId}::uuid, ${snapshotId}::uuid, ${expectedGeneration}::bigint,
        ${expectedFrontier}::bigint, ${confirmedPreviousDevice}::uuid) as result`;
      return row.result;
    },
    async replaceRecoveredBillingDeviceV2({ operationId, businessId, deviceId, snapshotId, expectedGeneration, expectedFrontier, confirmedPreviousDevice, deviceKey }) {
      // Only a session-checking runtime wrapper may verify snapshot delivery and
      // the live frontier atomically. Never fall back to owner credentials.
      if (!env.RUNTIME_DATABASE_URL) throw new RequestError(503, 'service_unavailable');
      const sql = database(env, 'RUNTIME_DATABASE_URL');
      const [row] = await sql`select tradebase_api.replace_recovered_billing_device_v2(decode(${hash}, 'hex'), ${operationId}::uuid,
        ${businessId}::uuid, ${deviceId}::uuid, ${snapshotId}::uuid, ${expectedGeneration}::bigint,
        ${expectedFrontier}::bigint, ${confirmedPreviousDevice}::uuid, ${deviceKey}::text) as result`;
      return row.result;
    },
    async attachmentUploadGrant(path, scope) {
      const sql = database(env, 'FILES_DATABASE_URL');
      const [row] = await sql`select * from tradebase_api.attachment_upload_grant(decode(${hash}, 'hex'), ${path},
        ${scope?.id ?? null}::uuid, ${scope?.generation ?? null}::bigint)`;
      return row;
    },
    async attachmentDownloadGrant(businessId, attachmentId) {
      const sql = database(env, 'FILES_DATABASE_URL');
      const [row] = await sql`select * from tradebase_api.attachment_download_grant(decode(${hash}, 'hex'), ${businessId}::uuid, ${attachmentId}::uuid)`;
      return row;
    },
    async finalizeAttachment(businessId, attachmentId, path, digest, scope) {
      const sql = database(env, 'FILES_DATABASE_URL');
      const [row] = await sql`select tradebase_api.finalize_worker_attachment(decode(${hash}, 'hex'), ${businessId}::uuid,
        ${attachmentId}::uuid, ${path}, ${digest}, ${scope?.id ?? null}::uuid, ${scope?.generation ?? null}::bigint) as result`;
      return row.result;
    },
    async invokeFile(operation, args, scope) {
      const sql = database(env, 'FILES_DATABASE_URL');
      const [row] = await sql`select tradebase_api.invoke_worker_file_rpc(decode(${hash}, 'hex'), ${operation},
        ${JSON.stringify(args)}::jsonb, ${scope?.id ?? null}::uuid, ${scope?.generation ?? null}::bigint) as result`;
      return row.result;
    },
  };
}

async function issueSession(env, identity, hash) {
  const sql = database(env, 'SESSION_DATABASE_URL');
  const allowProvision = permitsNewAccount(env, identity);
  if (env.AUTOMATIC_DEVICE_ENROLLMENT === 'true' || Number.isFinite(Date.parse(env.NEW_ACCOUNT_PROVISIONING_FROM ?? ''))) {
    const [session] = await sql`select * from tradebase_api.issue_enrollment_session(${identity.subject}, decode(${hash}, 'hex'),
      ${identity.expiresAt.toISOString()}::timestamptz, ${allowProvision}, ${env.PILOT_ACCOUNT_ID || null}::uuid)`;
    return session;
  }
  const [session] = await sql`select * from tradebase_api.issue_worker_session(${identity.subject}, decode(${hash}, 'hex'),
    ${identity.expiresAt.toISOString()}::timestamptz, ${allowProvision}, ${env.PILOT_ACCOUNT_ID || null}::uuid)`;
  return session;
}

// Accounts created before cutover must use their imported canonical mapping.
// Use Firebase's server-verified creation time, independent of the client clock,
// auth_time (which changes on sign-in), and any claims supplied in the request.
export function permitsNewAccount(env, identity) {
  if (identity.subject === env.PILOT_FIREBASE_SUBJECT) return true;
  const cutoff = Date.parse(env.NEW_ACCOUNT_PROVISIONING_FROM ?? '');
  return Number.isSafeInteger(identity.createdAt) && Number.isFinite(cutoff)
    && identity.createdAt > cutoff;
}

const isId = value => typeof value === 'string' && uuid.test(value);
const positiveCounter = value => typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value)
  && Number.isSafeInteger(Number(value));

function assertBillingBusiness(pilotBusiness, businessId) {
  if (pilotBusiness !== undefined && (!isId(pilotBusiness) || pilotBusiness.toLowerCase() !== businessId.toLowerCase())) {
    throw new RequestError(404, 'operation_not_supported');
  }
}

async function replaceBilling(request, access, v2 = false, pilotBusiness) {
  const body = await readObject(request, 1024);
  const { businessId, deviceId, snapshotId, expectedGeneration, expectedFrontier, confirmedPreviousDevice } = body;
  if (Object.keys(body).length !== (v2 ? 8 : 6)
      || (v2 && (!isId(body.operationId) || typeof body.deviceKey !== 'string' || !/^[0-9a-f]{64}$/.test(body.deviceKey)))
      || ![businessId, deviceId, snapshotId, confirmedPreviousDevice].every(isId)
      || deviceId.toLowerCase() === confirmedPreviousDevice.toLowerCase()
      || !positiveCounter(expectedGeneration) || Number(expectedGeneration) >= Number.MAX_SAFE_INTEGER
      || !positiveCounter(expectedFrontier)) throw new RequestError(400, 'invalid_request');

  if (v2) assertBillingBusiness(pilotBusiness, businessId);
  const result = v2 ? await access.replaceRecoveredBillingDeviceV2(body) : await access.replaceRecoveredBillingDevice(body);
  if (v2 && (result?.schemaVersion !== 2 || Object.keys(result).length !== 7 || !isId(result.accountId)
      || result.operationId !== body.operationId.toLowerCase() || result.snapshotId !== snapshotId.toLowerCase()
      || result.previousDeviceId !== confirmedPreviousDevice.toLowerCase() || result.previousGeneration !== expectedGeneration)) {
    throw new RequestError(503, 'service_unavailable');
  }
  const receipt = v2 ? result.receipt : result;
  const matches = value => value?.schemaVersion === 1 && value.businessId === businessId.toLowerCase()
    && value.deviceId === deviceId.toLowerCase() && value.generation === String(Number(expectedGeneration) + 1);
  const range = (value, kind) => matches(value) && Object.keys(value).length === 10
    && value.documentType === kind && isId(value.reservationId) && value.width === 6
    && typeof value.prefix === 'string' && /^[A-Z0-9-]{1,12}$/.test(value.prefix)
    && positiveCounter(value.firstNumber) && positiveCounter(value.nextUnreserved)
    && Number(value.nextUnreserved) - Number(value.firstNumber) === 64;
  if (!matches(receipt) || Object.keys(receipt).length !== 7 || receipt.frontier !== expectedFrontier
      || !range(receipt.invoiceRange, 'invoice') || !range(receipt.purchaseRange, 'purchase')
      || receipt.invoiceRange.nextUnreserved !== receipt.purchaseRange.firstNumber
      || receipt.invoiceRange.reservationId.toLowerCase() === receipt.purchaseRange.reservationId.toLowerCase()) {
    throw new RequestError(503, 'service_unavailable');
  }
  return result;
}

function safeError(error) {
  if (error instanceof RequestError || error instanceof FirebaseVerificationError) return [error.status, error.message];
  switch (error?.code) {
    case '28000': return [401, 'session_required'];
    case '42501': return [403, 'access_denied'];
    case '22P02':
    case '22023': return [400, 'invalid_request'];
    case '23505':
    case '23514':
    case '40001': return [409, 'conflict'];
    case '0A000': return [404, 'operation_not_supported'];
    case '54000': return [413, 'capacity_limit'];
    default: return [503, 'service_unavailable'];
  }
}

export function createWorker({ verify = verifyFirebaseIdentity, issue = issueSession, accessFor = makeAccess, files = handleFiles } = {}) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const origin = request.headers.get('origin');
      const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' });
      const json = (status, body) => Response.json(body, { status, headers });
      if (origin) {
        if (!env.ALLOWED_ORIGINS?.split(',').map(value => value.trim()).includes(origin)) return json(403, { error: 'origin_denied' });
        headers.set('Access-Control-Allow-Origin', origin);
        headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
        headers.set('Access-Control-Allow-Headers',
          'authorization, content-type, apikey, x-upsert, cache-control, x-client-info, prefer, x-tradebase-device-id, x-tradebase-device-generation');
      }
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      if (request.method === 'GET' && url.pathname === '/health' && !url.search) return json(200, { service: 'tradebase', version: 1 });
      const bearer = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/)?.[1];
      try {
        if (url.pathname === '/functions/v1/firebase-session' && request.method === 'POST' && !url.search) {
          if (!bearer) throw new RequestError(401, 'firebase_verification_required');
          const body = await readObject(request, 1024);
          if (Object.keys(body).length !== 1 || body.action !== 'exchange') throw new RequestError(400, 'invalid_request');
          const identity = await verify(bearer, env.FIREBASE_API_KEY);
          const token = hex(crypto.getRandomValues(new Uint8Array(32)));
          const session = await issue(env, identity, await hashToken(token));
          const expires = Math.floor((Date.parse(session?.expires_at) - Date.now()) / 1000);
          if (!uuid.test(session?.account_id ?? '') || !Number.isSafeInteger(expires) || expires < 1 || expires > 900) {
            throw new RequestError(503, 'session_unavailable');
          }
          return json(200, { access_token: token, refresh_token: 'firebase-managed', expires_in: expires, user: { id: session.account_id } });
        }
        if (!workerToken.test(bearer ?? '')) throw new RequestError(401, 'session_required');
        const access = accessFor(env, await hashToken(bearer));
        if (url.pathname === '/settings/v1/invoice-template' && request.method === 'POST' && !url.search) {
          const body = await readObject(request, 512);
          const { businessId, templateId, revision, operationId } = body;
          const size = Object.keys(body).length;
          const write = size === 4 && invoiceTemplates.has(templateId)
            && Number.isInteger(revision) && revision >= 0 && revision < 2147483647
            && typeof operationId === 'string' && uuid.test(operationId);
          if (typeof businessId !== 'string' || !uuid.test(businessId) || (size !== 1 && !write)) {
            throw new RequestError(400, 'invalid_request');
          }
          return json(200, await access.invoiceTemplateDefault(body));
        }
        if (url.pathname === '/recovery/v1/snapshot' && request.method === 'POST' && !url.search) {
          const body = await readObject(request, 2048);
          const { businessId, registrationId, requestId, snapshotId = null, cursor = '0', limit = 50 } = body;
          const fields = ['businessId', 'registrationId', 'requestId', 'snapshotId', 'cursor', 'limit'];
          if (Object.keys(body).some(key => !fields.includes(key))
            || ![businessId, registrationId, requestId].every(id => typeof id === 'string' && uuid.test(id))
            || (snapshotId !== null && (typeof snapshotId !== 'string' || !uuid.test(snapshotId)))
            || typeof cursor !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(cursor)
            || (snapshotId === null && cursor !== '0')
            || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new RequestError(400, 'invalid_request');
          return json(200, await access.recoverySnapshot({ businessId, registrationId, requestId, snapshotId, cursor, limit }));
        }
        if (url.pathname === '/recovery/v2/billing-preview') {
          if (env.BILLING_DEVICE_REPLACEMENT_V2 !== 'true' || request.method !== 'POST' || url.search) {
            throw new RequestError(404, 'operation_not_supported');
          }
          const body = await readObject(request, 512);
          const { businessId, snapshotId } = body;
          if (Object.keys(body).length !== 2 ||
            ![businessId, snapshotId].every(id => typeof id === 'string' && uuid.test(id))) {
            throw new RequestError(400, 'invalid_request');
          }
          assertBillingBusiness(env.BILLING_DEVICE_REPLACEMENT_V2_PILOT_BUSINESS, businessId);
          return json(200, await access.previewRecoveredBillingDevice({ businessId, snapshotId }));
        }
        if (url.pathname === '/recovery/v2/replace-billing') {
          if (env.BILLING_DEVICE_REPLACEMENT_V2 !== 'true' || request.method !== 'POST' || url.search) {
            throw new RequestError(404, 'operation_not_supported');
          }
          return json(200, await replaceBilling(request, access, true, env.BILLING_DEVICE_REPLACEMENT_V2_PILOT_BUSINESS));
        }
        if (url.pathname === '/recovery/v1/replace-billing') {
          if (env.BILLING_DEVICE_REPLACEMENT !== 'true' || request.method !== 'POST' || url.search) {
            throw new RequestError(404, 'operation_not_supported');
          }
          return json(200, await replaceBilling(request, access));
        }
        const fileResponse = await files(request, env, access);
        if (fileResponse) {
          const response = new Response(fileResponse.body, fileResponse);
          for (const [key, value] of headers) response.headers.set(key, value);
          return response;
        }
        if (url.pathname === '/auth/v1/user' && request.method === 'GET' && !url.search) {
          return json(200, await access.invoke('user'));
        }
        if (url.pathname === '/auth/v1/logout' && request.method === 'POST' && url.search === '?scope=local') {
          await access.invoke('logout');
          return new Response(null, { status: 204, headers });
        }
        if (url.pathname === '/rest/v1/business_members' && request.method === 'GET') {
          const params = url.searchParams;
          const account = params.get('user_id')?.match(/^eq\.(.+)$/)?.[1];
          if (!uuid.test(account ?? '') || [...params].length !== 4 || params.get('active') !== 'eq.true'
            || params.get('order') !== 'business_id.asc'
            || params.get('select') !== 'role,businesses(id,name,currency_code,owner_user_id,archived_at,version)') {
            throw new RequestError(400, 'invalid_request');
          }
          return json(200, await access.invoke('business_members', { user_id: account }));
        }
        if (request.method === 'GET' && ['/rest/v1/operations', '/rest/v1/attachment_metadata'].includes(url.pathname)) {
          const params = url.searchParams;
          const businessId = params.get('business_id')?.match(/^eq\.(.+)$/)?.[1];
          const id = params.get('id')?.match(/^eq\.(.+)$/)?.[1];
          const isAttachment = url.pathname.endsWith('/attachment_metadata');
          const fields = isAttachment ? '*' : 'id,command,payload,result,actor_user_id';
          if (!uuid.test(businessId ?? '') || !uuid.test(id ?? '') || [...params].length !== 3 || params.get('select') !== fields) {
            throw new RequestError(400, 'invalid_request');
          }
          return json(200, await access.invoke(isAttachment ? 'attachment_metadata' : 'operations', {
            business_id: businessId, [isAttachment ? 'attachment_id' : 'operation_id']: id,
          }));
        }
        const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z][a-z0-9_]{0,62})$/)?.[1];
        if (rpc && request.method === 'POST' && !url.search) {
          // PostgreSQL dispatches only operations present in its fixed registry.
          return json(200, await access.invoke(`rpc/${rpc}`, await readObject(request, 256 * 1024)));
        }
        return json(404, { error: 'operation_not_supported' });
      } catch (error) {
        const [status, code] = safeError(error);
        if (status === 503) headers.set('Retry-After', '3');
        return json(status, { error: code });
      }
    },
  };
}

export default createWorker();
