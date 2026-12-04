import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// Only allowlisted evidence leaves this process. Never log server bodies or errors.
const command = process.argv[2] ?? 'status';
const origin = process.env.CLOUD_HTTP_URL;
const key = process.env.CLOUD_HTTP_KEY;
const privatePath = process.env.CLOUD_HTTP_PRIVATE_STATE;
const evidence = [];
let state;
function emit(check, result, response, code, timing) {
  const row = { check, result, ...(response ? { status: response.status } : {}),
    ...(code ? { code: /^[a-zA-Z0-9_-]{1,80}$/.test(String(code)) ? String(code) : 'redacted' } : {}) };
  if (Number.isFinite(timing?.expiresIn) && timing.expiresIn > 0) row.expiresIn = timing.expiresIn;
  if (Number.isFinite(timing?.expiresAt)) row.expiresAt = new Date(timing.expiresAt * 1000).toISOString();
  evidence.push(row);
  console.log(JSON.stringify(row));
}
function insist(condition, check, response) {
  if (!condition) { emit(check, 'FAIL', response, response ? errorCode(response) : undefined); throw new Error('acceptance_failed'); }
  emit(check, 'PASS', response);
}
async function save() { await mkdir(dirname(privatePath), { recursive: true }); await writeFile(privatePath, JSON.stringify(state), { mode: 0o600 }); }
async function request(path, { method = 'GET', body, access, bytes, headers = {}, cache } = {}) {
  const response = await fetch(`${origin}${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(30000),
    ...(cache ? { cache } : {}),
    headers: { apikey: key, ...(access ? { Authorization: `Bearer ${access}` } : {}),
      'Content-Type': bytes ? 'image/png' : 'application/json', ...headers },
    ...(bytes ? { body: bytes } : body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const buffer = Buffer.from(await response.arrayBuffer());
  let data; try { data = JSON.parse(buffer.toString('utf8')); } catch { data = null; }
  const cacheHeaders = {};
  for (const name of ['cache-control', 'age', 'cf-cache-status', 'x-cache']) {
    const value = response.headers.get(name);
    cacheHeaders[name] = value === null ? null : /^[a-zA-Z0-9 .,;=_:\-]{0,160}$/.test(value) ? value : 'redacted';
  }
  return { status: response.status, ok: response.ok, data, buffer, cacheHeaders };
}
function errorCode(response) { return response.data?.error_code ?? response.data?.code ?? response.data?.error; }
function denied(response) { return [401, 403].includes(response.status); }
async function session(label) {
  const account = state.accounts[label];
  if (!account) { emit(`login_${label}`, 'BLOCKED', undefined, 'account_missing'); return null; }
  const response = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: account.email, password: account.password } });
  if (!response.ok) { emit(`login_${label}`, 'BLOCKED', response, errorCode(response)); return null; }
  insist(typeof response.data?.access_token === 'string' && typeof response.data?.refresh_token === 'string', `session_shape_${label}`);
  account.session = response.data;
  account.confirmationPending = false;
  await save();
  const user = await request('/auth/v1/user', { access: account.session.access_token });
  insist(user.ok && user.data.id === account.session.user.id && !!user.data.email_confirmed_at, `server_user_${label}`, user);
  account.serverConfirmed = true; await save();
  emit(`login_${label}`, 'PASS', response);
  return account;
}
async function rpc(name, body, access) { return request(`/rest/v1/rpc/${name}`, { method: 'POST', body, access }); }
async function baseline() {
  const read = await request('/rest/v1/businesses?select=id');
  insist(denied(read), 'anon_business_read_denied', read);
  const create = await rpc('create_business', { p_name: 'HTTP synthetic denied', p_currency_code: 'PKR', p_operation_id: randomUUID() });
  insist(denied(create), 'anon_business_rpc_denied', create);
}
async function signup() {
  const label = process.env.CLOUD_HTTP_ACCOUNT ?? 'a';
  if (!['a', 'b'].includes(label)) throw new Error('invalid_account');
  if (label === 'b' && !state.accounts.a?.signupAccepted) { emit('signup_b', 'BLOCKED', undefined, 'first_signup_not_accepted'); return; }
  const email = process.env.CLOUD_HTTP_EMAIL;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('email_required');
  if (state.accounts[label]?.signupAttempted) { emit(`signup_${label}`, 'BLOCKED', undefined, 'already_attempted_no_resend'); return; }
  const account = state.accounts[label] = { email, password: `Tb!${randomBytes(30).toString('base64url')}`, signupAttempted: true };
  await save(); // Persist before HTTP, including uncertain transport outcomes; never resend automatically.
  const response = await request('/auth/v1/signup', { method: 'POST', body: { email, password: account.password } });
  account.signupStatus = response.status;
  account.signupCode = errorCode(response);
  account.signupAccepted = response.ok;
  account.confirmationPending = response.ok && !response.data?.access_token;
  if (response.data?.access_token) account.session = response.data;
  await save();
  emit(`signup_${label}`, response.ok ? (account.confirmationPending ? 'CONFIRMATION_REQUIRED' : 'SESSION_RETURNED') : 'BLOCKED', response, errorCode(response));
}
async function resendSignup() {
  const label = process.env.CLOUD_HTTP_ACCOUNT ?? 'a';
  const account = state.accounts[label];
  if (process.env.CLOUD_HTTP_CONFIRM_RESEND !== 'yes') { emit('signup_resend', 'BLOCKED', undefined, 'explicit_resend_authorization_required'); return; }
  if (!account?.signupAccepted || account.serverConfirmed || account.signupResendAttempted) { emit('signup_resend', 'BLOCKED', undefined, 'account_ineligible_or_already_attempted'); return; }
  account.signupResendAttempted = true; await save();
  const response = await request('/auth/v1/resend', { method: 'POST', body: { type: 'signup', email: account.email } });
  emit('signup_resend', response.ok ? 'MANUAL_CONFIRMATION_REQUIRED' : 'BLOCKED', response, errorCode(response));
}
async function recovery(verify = false) {
  const label = process.env.CLOUD_HTTP_ACCOUNT ?? 'a';
  const account = state.accounts[label];
  if (!account?.signupAccepted) { emit('recovery', 'BLOCKED', undefined, 'accepted_account_required'); return; }
  if (!verify) {
    if (account.recoveryAttempted) { emit('recovery', 'BLOCKED', undefined, 'already_attempted_no_resend'); return; }
    account.recoveryAttempted = true; await save();
    const response = await request('/auth/v1/recover', { method: 'POST', body: { email: account.email } });
    emit('recovery_email_request', response.ok ? 'MANUAL_OTP_REQUIRED' : 'BLOCKED', response, errorCode(response));
    return;
  }
  const otp = process.env.CLOUD_HTTP_RECOVERY_OTP;
  if (!/^\d{6}$/.test(otp ?? '')) throw new Error('manual_otp_required');
  const verified = await request('/auth/v1/verify', { method: 'POST', body: { email: account.email, token: otp, type: 'recovery' } });
  if (!verified.ok) { emit('recovery_verify', 'BLOCKED', verified, errorCode(verified)); return; }
  const user = await request('/auth/v1/user', { access: verified.data.access_token });
  insist(user.ok && user.data.email?.toLowerCase() === account.email.toLowerCase(), 'recovery_server_user');
  const password = `Tb!${randomBytes(30).toString('base64url')}`;
  // Save candidate before mutation so a lost response can be resolved without guessing.
  account.recoveryCandidatePassword = password; await save();
  const updated = await request('/auth/v1/user', { method: 'PUT', body: { password }, access: verified.data.access_token });
  insist(updated.ok && updated.data.id === user.data.id, 'recovery_password_updated');
  account.password = password; delete account.recoveryCandidatePassword; await save();
  await session(label);
}
async function authenticated(label) {
  const account = await session(label);
  if (!account) return null;
  const wrong = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: account.email, password: randomBytes(30).toString('base64url') } });
  insist([400, 401, 403].includes(wrong.status) && errorCode(wrong) === 'invalid_credentials', `wrong_password_denied_${label}`, wrong);
  const oldRefresh = account.session.refresh_token;
  const refresh = await request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: oldRefresh } });
  insist(refresh.ok && refresh.data.refresh_token !== oldRefresh, `refresh_rotates_${label}`, refresh);
  // Preserve an authentic signed JWT for a future expiry check; never fabricate/sign a JWT.
  const expiresAt = tokenExpiry(account.session);
  insist(Number.isFinite(expiresAt), `signed_token_expiry_present_${label}`);
  if (!state.expiryCandidate?.expiresAt) state.expiryCandidate = { access: account.session.access_token, expiresAt };
  account.session = refresh.data; await save();
  const refreshedUser = await request('/auth/v1/user', { access: account.session.access_token });
  insist(refreshedUser.ok && refreshedUser.data.id === account.session.user.id, `refreshed_server_user_${label}`, refreshedUser);
  return account;
}
function tokenExpiry(sessionData) {
  return sessionData.expires_at ?? JSON.parse(Buffer.from(sessionData.access_token.split('.')[1], 'base64url').toString('utf8')).exp;
}
async function captureExpiry() {
  const account = await session('a');
  if (!account) return;
  const expiresAt = tokenExpiry(account.session);
  const expiresIn = account.session.expires_in;
  insist(Number.isFinite(expiresAt) && Number.isFinite(expiresIn) && expiresIn > 0, 'capture_actual_token_lifetime');
  // Deliberately replace the earlier long-lived candidate with this real server token.
  state.expiryCandidate = { access: account.session.access_token, expiresAt, expiresIn };
  await save();
  emit('capture_expiry', 'PASS', undefined, undefined, { expiresAt, expiresIn });
}
async function expiredToken() {
  const candidate = state.expiryCandidate;
  if (candidate?.expiresAt && Date.now() > (candidate.expiresAt + 60) * 1000) {
    const expired = await request('/auth/v1/user', { access: candidate.access });
    insist([401, 403].includes(expired.status) && (/expir/i.test(errorCode(expired) ?? '') || /expir/i.test(expired.data?.msg ?? expired.data?.message ?? '')), 'actual_expired_jwt_denied', expired);
  } else emit('actual_expired_jwt_denied', 'PENDING', undefined, 'wait_for_real_token_expiry');
}
async function logout(account, label) {
  const response = await request('/auth/v1/logout?scope=local', { method: 'POST', access: account.session.access_token });
  insist(response.ok, `server_logout_${label}`, response);
  const revoked = await request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: account.session.refresh_token } });
  insist([400, 401, 403].includes(revoked.status) && ['refresh_token_not_found', 'refresh_token_already_used', 'session_not_found'].includes(errorCode(revoked)), `logout_refresh_revoked_${label}`, revoked);
  delete account.session; await save();
}
async function auth(withIsolation = false) {
  const accounts = {};
  try {
    for (const label of ['a', 'b']) accounts[label] = await authenticated(label);
    await expiredToken();
    if (withIsolation) {
      if (accounts.a && accounts.b) {
        const suites = withIsolation === 'financial' ? [() => goldenFinancial(accounts.a, accounts.b)] : [() => isolation(accounts.a, accounts.b), () => goldenFinancial(accounts.a, accounts.b)];
        let failed = false;
        for (const suite of suites) {
          try { await suite(); }
          catch (error) { if (error.message !== 'acceptance_failed') throw error; failed = true; }
        }
        if (failed) throw new Error('acceptance_failed');
      }
      else emit('tenant_and_storage', 'BLOCKED', undefined, 'two_confirmed_accounts_required');
    }
  } finally {
    for (const label of ['a', 'b']) if (accounts[label]?.session) await logout(accounts[label], label);
  }
}
async function run() {
  await baseline();
  if (process.env.CLOUD_HTTP_STAGE !== 'ready') { emit('authenticated_acceptance', 'BLOCKED', undefined, 'deployment_ready_required'); return; }
  await auth(true);
}
async function isolation(a, b) {
  const access = a.session.access_token;
  state.fixture ??= { operation: randomUUID(), attachment: randomUUID() }; await save();
  const fixture = state.fixture;
  const created = await rpc('create_business', { p_name: 'HTTP synthetic acceptance', p_currency_code: 'PKR', p_operation_id: fixture.operation }, access);
  insist(created.ok && typeof created.data === 'string', 'synthetic_business_created');
  fixture.business = created.data; await save();
  const retry = await rpc('create_business', { p_name: 'HTTP synthetic acceptance', p_currency_code: 'PKR', p_operation_id: fixture.operation }, access);
  insist(retry.ok && retry.data === fixture.business, 'business_rpc_idempotent');
  const own = await request(`/rest/v1/businesses?select=id&id=eq.${fixture.business}`, { access });
  insist(own.ok && own.data.length === 1, 'owner_business_visible');
  const foreign = await request(`/rest/v1/businesses?select=id&id=eq.${fixture.business}`, { access: b.session.access_token });
  insist(foreign.ok && Array.isArray(foreign.data) && foreign.data.length === 0, 'foreign_business_hidden');
  const escalation = await rpc('set_business_member', { p_business_id: fixture.business, p_user_id: b.session.user.id, p_role: 'owner', p_active: true }, b.session.access_token);
  insist(denied(escalation) && errorCode(escalation) === '42501', 'foreign_membership_rpc_denied');
  const forbidden = await rpc('post_command', { business_id: fixture.business, operation_id: randomUUID(), command: 'opening_cash', payload: {} }, b.session.access_token);
  insist(denied(forbidden) && errorCode(forbidden) === '42501', 'foreign_financial_rpc_denied');
  fixture.customer ??= randomUUID(); await save();
  const existingCustomer = await request(`/rest/v1/customers?select=id&id=eq.${fixture.customer}&business_id=eq.${fixture.business}`, { access });
  insist(existingCustomer.ok && Array.isArray(existingCustomer.data), 'attachment_customer_lookup', existingCustomer);
  if (existingCustomer.data.length === 0) {
    const customer = await request('/rest/v1/customers', { method: 'POST', access, body: { id: fixture.customer, business_id: fixture.business, name: 'HTTP synthetic attachment customer' } });
    insist(customer.ok, 'attachment_customer_created', customer);
  }
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const objectPath = `${fixture.business}/customers/${fixture.customer}/${fixture.attachment}`;
  const metadata = await request(`/rest/v1/attachment_metadata?select=*&business_id=eq.${fixture.business}&id=eq.${fixture.attachment}`, { access });
  insist(metadata.ok && Array.isArray(metadata.data), 'attachment_reservation_reconcile', metadata);
  if (metadata.data.length) {
    const item = metadata.data[0];
    insist(item.object_path === objectPath && item.expected_sha256 === hash && Number(item.size_bytes) === bytes.length && item.actor_user_id === a.session.user.id, 'attachment_saved_reservation_matches');
    fixture.reserved = true;
  } else {
    const reserve = await request('/rest/v1/attachment_metadata', { method: 'POST', access, body: { business_id: fixture.business, id: fixture.attachment, entity_type: 'customers', entity_id: fixture.customer, actor_user_id: a.session.user.id, name: 'http-synthetic.png', mime_type: 'image/png', size_bytes: bytes.length, expected_sha256: hash } });
    insist(reserve.ok, 'attachment_reserved', reserve); fixture.reserved = true;
  }
  await save();
  const existingObject = await request(`/storage/v1/object/authenticated/tradebase-attachments/${objectPath}`, { access });
  if (existingObject.ok) {
    insist(existingObject.buffer.length === bytes.length && createHash('sha256').update(existingObject.buffer).digest('hex') === hash, 'attachment_existing_bytes_match', existingObject);
    fixture.uploaded = true; await save();
  } else {
    insist([400, 404].includes(existingObject.status), 'attachment_absence_before_upload', existingObject);
    const upload = await request(`/storage/v1/object/tradebase-attachments/${objectPath}`, { method: 'POST', access, bytes });
    insist(upload.ok, 'attachment_uploaded', upload); fixture.uploaded = true; await save();
  }
  const downloaded = await request(`/storage/v1/object/authenticated/tradebase-attachments/${objectPath}`, { access });
  insist(downloaded.ok && downloaded.buffer.length === bytes.length && createHash('sha256').update(downloaded.buffer).digest('hex') === hash, 'attachment_download_byte_sha256');
  const cross = await request(`/storage/v1/object/authenticated/tradebase-attachments/${objectPath}`, { access: b.session.access_token });
  insist([400, 401, 403, 404].includes(cross.status), 'foreign_attachment_download_denied');
  const finalize = await rpc('finalize_attachment', { p_business_id: fixture.business, p_attachment_id: fixture.attachment }, access);
  insist(finalize.ok, 'attachment_client_assertion_finalized');
  await storageControls(a, b, fixture, objectPath, bytes, hash);
}
async function rows(table, business, access, select = '*') {
  const response = await request(`/rest/v1/${table}?select=${select}&business_id=eq.${business}`, { access });
  insist(response.ok && Array.isArray(response.data), `read_${table}`, response);
  return response.data;
}
async function stableId(fixture, label) {
  fixture.ids ??= {}; fixture.ids[label] ??= randomUUID(); await save(); return fixture.ids[label];
}
async function post(fixture, label, commandName, payload, access) {
  fixture.commands ??= {};
  const saved = fixture.commands[label] ??= { operation: randomUUID(), command: commandName, payload };
  insist(saved.command === commandName && isDeepStrictEqual(saved.payload, payload), `stable_payload_${label}`);
  await save();
  const response = await rpc('post_command', { business_id: fixture.business, operation_id: saved.operation, command: saved.command, payload: saved.payload }, access);
  insist(response.ok && response.data && typeof response.data === 'object', `command_${label}`, response);
  if (saved.result) insist(isDeepStrictEqual(saved.result, response.data), `retry_result_${label}`);
  saved.result = response.data; await save(); return response.data;
}
async function rejectCommand(fixture, label, commandName, payload, access, code, messagePattern) {
  const operation = await stableId(fixture, `reject_${label}`);
  const response = await rpc('post_command', { business_id: fixture.business, operation_id: operation, command: commandName, payload }, access);
  insist(!response.ok && errorCode(response) === code && (!messagePattern || messagePattern.test(response.data?.message ?? '')), label, response);
}
async function master(fixture, label, table, fields, access) {
  const id = await stableId(fixture, label);
  const response = await request(`/rest/v1/${table}?select=id&id=eq.${id}&business_id=eq.${fixture.business}`, { access });
  insist(response.ok && Array.isArray(response.data), `master_lookup_${label}`, response);
  if (!response.data.length) {
    const inserted = await request(`/rest/v1/${table}`, { method: 'POST', access, body: { id, business_id: fixture.business, ...fields } });
    insist(inserted.ok, `master_insert_${label}`, inserted);
  }
  return id;
}
async function storageControls(a, b, fixture, objectPath, bytes, hash) {
  const bucket = '/storage/v1/object';
  const path = `tradebase-attachments/${objectPath}`;
  const validHash = (response) => response.ok && response.buffer.length === bytes.length && createHash('sha256').update(response.buffer).digest('hex') === hash;
  const blocked = (response) => [400, 401, 403, 404].includes(response.status);
  const unsigned = await request(`${bucket}/authenticated/${path}`);
  insist(blocked(unsigned), 'anonymous_attachment_download_denied', unsigned);
  const unreservedPath = `${fixture.business}/customers/${fixture.customer}/${await stableId(fixture, 'unreserved_attachment')}`;
  const unreserved = await request(`${bucket}/tradebase-attachments/${unreservedPath}`, { method: 'POST', access: a.session.access_token, bytes });
  insist(blocked(unreserved), 'attachment_upload_without_reservation_denied', unreserved);
  const foreignUpload = await request(`${bucket}/tradebase-attachments/${unreservedPath}`, { method: 'POST', access: b.session.access_token, bytes });
  insist(blocked(foreignUpload), 'foreign_attachment_upload_denied', foreignUpload);
  const anonUpload = await request(`${bucket}/tradebase-attachments/${unreservedPath}`, { method: 'POST', bytes });
  insist(blocked(anonUpload), 'anonymous_attachment_upload_denied', anonUpload);
  const overwrite = await request(`${bucket}/${path}`, { method: 'PUT', access: a.session.access_token, bytes: Buffer.from('immutable-change') });
  insist(blocked(overwrite), 'attachment_overwrite_denied', overwrite);
  const upsert = await request(`${bucket}/${path}`, { method: 'POST', access: a.session.access_token, bytes: Buffer.from('immutable-change'), headers: { 'x-upsert': 'true' } });
  insist(blocked(upsert), 'attachment_upsert_denied', upsert);
  const deletion = await request(`${bucket}/tradebase-attachments`, { method: 'DELETE', access: a.session.access_token, body: { prefixes: [objectPath] } });
  insist(blocked(deletion) || (deletion.ok && Array.isArray(deletion.data) && deletion.data.length === 0), 'attachment_delete_denied_or_zero_rows', deletion);
  const after = await request(`${bucket}/authenticated/${path}`, { access: a.session.access_token });
  insist(validHash(after), 'attachment_immutable_after_write_attempts', after);
  const sign = async (access) => request(`${bucket}/sign/${path}`, { method: 'POST', access, body: { expiresIn: 120 } });
  const ownerSigned = await sign(a.session.access_token);
  insist(ownerSigned.ok && typeof ownerSigned.data?.signedURL === 'string', 'owner_signed_url_created', ownerSigned);
  const capability = ownerSigned.data.signedURL;
  insist(capability.startsWith('/object/sign/') || capability.startsWith('/storage/v1/object/sign/'), 'signed_url_same_origin_path');
  const signedPath = capability.startsWith('/storage/v1/') ? capability : `/storage/v1${capability}`;
  insist(validHash(await request(signedPath)), 'signed_url_download_byte_sha256');
  const foreignSign = await sign(b.session.access_token);
  insist(blocked(foreignSign), 'foreign_signed_url_creation_denied', foreignSign);
  const anonymousSign = await sign();
  insist(blocked(anonymousSign), 'anonymous_signed_url_creation_denied', anonymousSign);
  const membership = { p_business_id: fixture.business, p_user_id: b.session.user.id, p_role: 'member', p_active: true };
  const added = await rpc('set_business_member', membership, a.session.access_token);
  insist(added.ok, 'member_added_for_revocation_probe', added);
  try {
    const memberRead = await request(`${bucket}/authenticated/${path}`, { access: b.session.access_token });
    insist(validHash(memberRead), 'active_member_attachment_hash', memberRead);
    const memberSign = await sign(b.session.access_token);
    insist(memberSign.ok && typeof memberSign.data?.signedURL === 'string', 'active_member_signed_url_created', memberSign);
    const removed = await rpc('set_business_member', { ...membership, p_active: false }, a.session.access_token);
    insist(removed.ok, 'member_revoked_without_refresh', removed);
    const revokedRead = await request(`${bucket}/authenticated/${path}`, { access: b.session.access_token });
    let revocationFailed = !blocked(revokedRead);
    emit('revoked_same_jwt_attachment_denied', blocked(revokedRead) ? 'PASS' : 'FAIL', revokedRead);
    const freshPathRead = await request(`${bucket}/authenticated/${path}?acceptance_probe=${randomUUID()}`, { access: b.session.access_token, headers: { 'Cache-Control': 'no-cache' } });
    if (!blocked(freshPathRead)) revocationFailed = true;
    emit('revoked_same_jwt_uncached_attachment_denied', blocked(freshPathRead) ? 'PASS' : 'FAIL', freshPathRead);
    const revokedSign = await sign(b.session.access_token);
    insist(blocked(revokedSign), 'revoked_same_jwt_signed_url_creation_denied', revokedSign);
    const hidden = await request(`/rest/v1/businesses?select=id&id=eq.${fixture.business}`, { access: b.session.access_token });
    insist(hidden.ok && Array.isArray(hidden.data) && hidden.data.length === 0, 'revoked_same_jwt_business_hidden', hidden);
    const memberCapability = memberSign.data.signedURL;
    insist(memberCapability.startsWith('/object/sign/') || memberCapability.startsWith('/storage/v1/object/sign/'), 'member_signed_url_same_origin_path');
    const retained = await request(memberCapability.startsWith('/storage/v1/') ? memberCapability : `/storage/v1${memberCapability}`);
    insist(validHash(retained), 'existing_signed_capability_survives_membership_revocation', retained);
    emit('signed_url_revocation_limit', 'LIMITATION', undefined, 'issued_capability_valid_until_expiry');
    if (revocationFailed) throw new Error('acceptance_failed');
  } finally {
    const cleanup = await rpc('set_business_member', { ...membership, p_active: false }, a.session.access_token);
    insist(cleanup.ok, 'revocation_probe_membership_left_inactive', cleanup);
  }
}
async function storageDiagnostics() {
  const fixture = state.fixture;
  if (!fixture?.business || !fixture.customer || !fixture.attachment) { emit('storage_diagnostics', 'BLOCKED', undefined, 'existing_attachment_fixture_required'); return; }
  const accounts = {};
  let membership;
  let strictFailure = false;
  const diagnostics = [];
  try {
    accounts.a = await session('a');
    accounts.b = await session('b');
    if (!accounts.a || !accounts.b) return;
    const ownerAccess = accounts.a.session.access_token;
    const memberAccess = accounts.b.session.access_token;
    const metadata = await request(`/rest/v1/attachment_metadata?select=expected_sha256,size_bytes&business_id=eq.${fixture.business}&id=eq.${fixture.attachment}`, { access: ownerAccess });
    insist(metadata.ok && metadata.data?.length === 1, 'diagnostic_existing_metadata', metadata);
    const expected = metadata.data[0];
    const exactPath = `/storage/v1/object/authenticated/tradebase-attachments/${fixture.business}/customers/${fixture.customer}/${fixture.attachment}`;
    membership = { p_business_id: fixture.business, p_user_id: accounts.b.session.user.id, p_role: 'member', p_active: true };
    insist((await rpc('set_business_member', membership, ownerAccess)).ok, 'diagnostic_membership_activated');
    const modes = [
      { name: 'raw', options: {} },
      { name: 'request_no_cache', options: { headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } } },
      { name: 'fetch_no_store', options: { cache: 'no-store' } },
      { name: 'request_no_cache_and_fetch_no_store', options: { cache: 'no-store', headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } } },
      { name: 'unique_query', options: {}, unique: true },
    ];
    for (const phase of ['before', 'after']) {
      if (phase === 'after') {
        const removed = await rpc('set_business_member', { ...membership, p_active: false }, ownerAccess);
        insist(removed.ok, 'diagnostic_membership_revoked_same_jwt', removed);
      }
      for (const mode of modes) {
        const response = await request(mode.unique ? `${exactPath}?acceptance_probe=${randomUUID()}` : exactPath, { ...mode.options, access: memberAccess });
        const deniedRead = [400, 401, 403, 404].includes(response.status);
        const bytesMatch = response.ok && response.buffer.length === Number(expected.size_bytes) && createHash('sha256').update(response.buffer).digest('hex') === expected.expected_sha256;
        const row = { check: `storage_diagnostic_${phase}_${mode.name}`, result: deniedRead ? 'BLOCKED' : bytesMatch ? 'READABLE_MATCHING_HASH' : 'UNEXPECTED', status: response.status, headers: response.cacheHeaders };
        diagnostics.push(row); console.log(JSON.stringify(row));
        if (phase === 'before') insist(bytesMatch, `diagnostic_active_member_${mode.name}`, response);
        else if (mode.name === 'raw') {
          strictFailure = !deniedRead;
          emit('revoked_same_jwt_attachment_denied', deniedRead ? 'PASS' : 'FAIL', response);
        }
      }
    }
  } finally {
    state.storageDiagnostics = { checkedAt: new Date().toISOString(), observations: diagnostics, strictRawFailure: strictFailure };
    try {
      if (membership && accounts.a?.session) {
        const cleanup = await rpc('set_business_member', { ...membership, p_active: false }, accounts.a.session.access_token);
        insist(cleanup.ok, 'diagnostic_membership_left_inactive', cleanup);
      }
    } finally {
      await save();
      for (const label of ['a', 'b']) if (accounts[label]?.session) await logout(accounts[label], label);
    }
  }
  if (strictFailure) throw new Error('acceptance_failed');
}
async function goldenFinancial(a, b) {
  const access = a.session.access_token;
  state.golden ??= { operation: randomUUID() }; const f = state.golden; await save();
  const business = await rpc('create_business', { p_name: 'HTTP original financial golden', p_currency_code: 'PKR', p_operation_id: f.operation }, access);
  insist(business.ok && typeof business.data === 'string', 'golden_business_created', business);
  f.business = business.data; await save();
  const customer = await master(f, 'customer', 'customers', { name: 'Golden customer' }, access);
  const supplier = await master(f, 'supplier', 'suppliers', { name: 'Golden supplier' }, access);
  const warehouse = await master(f, 'warehouse', 'warehouses', { name: 'Golden warehouse' }, access);
  const product = await master(f, 'product', 'catalog_items', { name: 'Golden product', kind: 'product', sku: 'HTTP-GOLDEN-P' }, access);
  const cash = await post(f, 'setup', 'setup', { name: 'Cash' }, access);
  const financial_account_id = cash.id;
  const transaction_date = '2026-12-04';
  const money = (amount_minor) => ({ transaction_date, financial_account_id, amount_minor });
  const contribution = money(10000000);
  await post(f, 'capital', 'owner_contribution', contribution, access);
  await post(f, 'capital', 'owner_contribution', contribution, access);
  // The collision must reuse the original committed operation, not a fresh key.
  const collision = await rpc('post_command', { business_id: f.business, operation_id: f.commands.capital.operation, command: 'owner_contribution', payload: { ...contribution, amount_minor: 10000001 } }, access);
  insist(!collision.ok && errorCode(collision) === 'P0001' && /Idempotency key collision/.test(collision.data?.message ?? ''), 'committed_payload_collision_denied', collision);
  const item = (quantity_milli, unit_price_minor) => ({ catalog_item_id: product, quantity_milli, unit_price_minor });
  const purchase = await post(f, 'purchase', 'purchase', { transaction_date, party_id: supplier, warehouse_id: warehouse, items: [item(100000, 80000)] }, access);
  const invoice = await post(f, 'invoice', 'invoice', { transaction_date, party_id: customer, warehouse_id: warehouse, items: [item(10000, 120000)] }, access);
  for (const [label, amount] of [['receipt_first', 500000], ['receipt_second', 700000]]) await post(f, label, 'receipt', { ...money(amount), party_id: customer, allocations: [{ document_id: invoice.id, amount_minor: amount }] }, access);
  await post(f, 'supplier_payment', 'supplier_payment', { ...money(2000000), party_id: supplier, allocations: [{ document_id: purchase.id, amount_minor: 2000000 }] }, access);
  await post(f, 'expense', 'expense', money(150000), access);
  await post(f, 'sales_return', 'sales_return', { transaction_date, invoice_id: invoice.id, items: [{ invoice_item_id: invoice.item_ids[0], quantity_milli: 2000, restock: true }] }, access);
  await post(f, 'refund', 'refund', { ...money(240000), party_type: 'customer', party_id: customer }, access);
  const report = async (name, start = null, end = transaction_date, token = access) => {
    const response = await rpc('cloud_report', { p_business_id: f.business, p_report: name, p_start: start, p_end: end }, token);
    insist(response.ok && response.data?.data, `report_${name}`, response); return response.data.data;
  };
  const inventory = await report('inventory');
  insist(inventory.value_minor === '7360000' && inventory.stocks.some((s) => s.catalog_item_id === product && s.quantity_milli === '92000'), 'golden_inventory_92_value_7360000');
  const balances = await report('financial_account_balances');
  insist(balances.accounts.some((r) => r.financial_account_id === financial_account_id && r.balance_minor === '8810000'), 'golden_cash_8810000');
  const profit = await report('profit_loss', transaction_date);
  insist(profit.revenue_minor === '960000' && profit.profit_minor === '170000', 'golden_revenue_960000_profit_170000');
  const balance = await report('balance_sheet', transaction_date);
  insist(balance.assets_minor === '16170000' && balance.liabilities_minor === '6000000' && balance.equity_including_accumulated_profit_minor === '10170000' && balance.difference_minor === '0', 'golden_balance_sheet_exact');
  insist((await report('trial_balance')).difference_minor === '0', 'golden_trial_balance_zero_difference');
  insist((await report('purchase_summary')).purchase_minor === '8000000', 'golden_purchase_summary');
  insist((await report('sales_summary')).net_sales_minor === '960000', 'golden_sales_summary');
  insist((await report('profit_loss', '2026-12-05', '2026-12-05')).profit_minor === '0', 'report_period_excludes_prior_activity');
  insist((await report('inventory', null, '2026-12-03')).value_minor === '0', 'report_asof_excludes_future_stock');
  const reconcile = await rpc('reconcile_business', { p_business_id: f.business }, access);
  insist(reconcile.ok && reconcile.data?.ok === true, 'golden_server_reconciliation', reconcile);
  const lines = await rows('journal_lines', f.business, access);
  const entries = await rows('journal_entries', f.business, access);
  const sum = (key) => lines.filter((r) => r.account_key === key).reduce((n, r) => n + BigInt(r.debit_minor) - BigInt(r.credit_minor), 0n);
  insist(sum('accounts_receivable') === 0n && sum('accounts_payable') === -6000000n, 'golden_zero_ar_ap_6000000');
  insist(entries.every((entry) => entry.state === 'posted' && lines.filter((r) => r.journal_entry_id === entry.id).reduce((n, r) => n + BigInt(r.debit_minor) - BigInt(r.credit_minor), 0n) === 0n), 'golden_all_journals_balanced_posted');
  const snapshot = async () => {
    const result = {};
    for (const table of ['operations', 'journal_entries', 'journal_lines', 'stock_balances', 'stock_movements', 'financial_audit']) result[table] = (await rows(table, f.business, access)).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
    return result;
  };
  const before = await snapshot();
  await rejectCommand(f, 'oversell_rejected', 'invoice', { transaction_date, party_id: customer, warehouse_id: warehouse, items: [item(93000, 120000)] }, access, 'P0001', /Insufficient stock/);
  await rejectCommand(f, 'insufficient_cash_rejected', 'expense', money(99999999), access, 'P0001', /Insufficient/);
  await rejectCommand(f, 'fractional_money_rejected', 'expense', money(1.5), access, 'P0001', /Integer required/);
  await rejectCommand(f, 'client_total_rejected', 'expense', { ...money(1), total_minor: 1 }, access, 'P0001', /Unsupported payload fields/);
  insist(isDeepStrictEqual(before, await snapshot()), 'rejected_commands_atomic_all_financial_tables');
  const raw = await request('/rest/v1/journal_lines', { method: 'POST', access, body: { business_id: f.business, journal_entry_id: randomUUID(), account_key: 'cash', debit_minor: 1 } });
  insist(denied(raw) && errorCode(raw) === '42501', 'raw_journal_insert_denied', raw);
  const foreignReport = await rpc('cloud_report', { p_business_id: f.business, p_report: 'balance_sheet' }, b.session.access_token);
  insist(denied(foreignReport) && errorCode(foreignReport) === '42501', 'foreign_financial_report_denied', foreignReport);
  const anonReport = await rpc('cloud_report', { p_business_id: f.business, p_report: 'balance_sheet' });
  insist(denied(anonReport), 'anonymous_financial_report_denied', anonReport);
  await lifecycleFinancial(a, b, f, money);
  await businessLifecycle(a, f);
}
async function businessLifecycle(a, f) {
  const access = a.session.access_token;
  if (f.businessLifecycleComplete) { emit('business_archive_restore_lifecycle', 'PREVIOUSLY_PASSED'); return; }
  const businessRead = await request(`/rest/v1/businesses?select=id,version,archived_at&id=eq.${f.business}`, { access });
  insist(businessRead.ok && businessRead.data?.length === 1, 'business_lifecycle_read', businessRead);
  const historyBefore = await rows('financial_documents', f.business, access);
  let business = businessRead.data[0];
  const args = (archived, version) => ({ p_business_id: f.business, p_archived: archived, p_expected_version: version, p_reason: 'HTTP business lifecycle acceptance' });
  if (!business.archived_at) {
    const archive = await rpc('set_business_archived', args(true, business.version), access);
    insist(archive.ok && Number(archive.data) === Number(business.version) + 1, 'business_archive_increments_version', archive);
    business = { ...business, archived_at: true, version: archive.data };
  }
  try {
    await post(f, 'setup', 'setup', { name: 'Cash' }, access);
    await rejectCommand(f, 'archived_business_new_command_denied', 'expense', {}, access, '55000');
    const rawMaster = await request('/rest/v1/customers', { method: 'POST', access, body: { business_id: f.business, name: 'Must not exist in archived business', id: await stableId(f, 'archived_rejected_master') } });
    insist(!rawMaster.ok && errorCode(rawMaster) === '55000', 'archived_business_master_insert_denied', rawMaster);
    const history = await rows('financial_documents', f.business, access);
    insist(history.some((r) => r.id === f.commands.invoice.result.id) && history.some((r) => r.id === f.commands.purchase.result.id)
      && isDeepStrictEqual(history.map((r) => r.id).sort(), historyBefore.map((r) => r.id).sort()), 'archived_business_history_readable');
    const stale = await rpc('set_business_archived', args(false, Number(business.version) - 1), access);
    insist(!stale.ok && errorCode(stale) === '40001', 'business_restore_stale_version_denied', stale);
  } finally {
    const restored = await rpc('set_business_archived', args(false, business.version), access);
    insist(restored.ok && Number(restored.data) === Number(business.version) + 1, 'business_restore_increments_version', restored);
  }
  f.businessLifecycleComplete = true; await save();
  const audit = await rows('lifecycle_audit', f.business, access);
  insist(audit.some((r) => r.entity_type === 'businesses' && r.action === 'archive') && audit.some((r) => r.entity_type === 'businesses' && r.action === 'restore'), 'business_lifecycle_audit_retained');
  const tamper = await request(`/rest/v1/lifecycle_audit?business_id=eq.${f.business}`, { method: 'PATCH', access, body: { reason: 'Must not change' } });
  insist(denied(tamper) && errorCode(tamper) === '42501', 'raw_lifecycle_audit_edit_denied', tamper);
}
async function lifecycleFinancial(a, b, f, money) {
  const access = a.session.access_token;
  const unused = await master(f, 'unused_customer', 'customers', { name: 'HTTP lifecycle unused customer' }, access);
  if (!f.lifecycleComplete) {
    let current = (await rows('customers', f.business, access)).find((r) => r.id === unused);
    const argumentsFor = (archived, version) => ({ p_business_id: f.business, p_entity_type: 'customers', p_entity_id: unused, p_archived: archived, p_expected_version: version, p_reason: 'HTTP lifecycle acceptance' });
    if (!current.archived_at) {
      const archived = await rpc('set_master_archived', argumentsFor(true, current.version), access);
      insist(archived.ok && Number(archived.data) === Number(current.version) + 1, 'master_archive_increments_version', archived);
      current = { ...current, archived_at: true, version: archived.data };
    }
    const stale = await rpc('set_master_archived', argumentsFor(false, Number(current.version) - 1), access);
    insist(!stale.ok && errorCode(stale) === '40001', 'stale_lifecycle_version_denied', stale);
    const edit = await rpc('update_master', { business_id: f.business, table_name: 'customers', id: unused, expected_version: current.version, patch: { name: 'Blocked archived edit' } }, access);
    insist(denied(edit) && errorCode(edit) === '42501', 'archived_master_edit_denied', edit);
    await rejectCommand(f, 'archived_customer_receipt_denied', 'receipt', { ...money(1), party_id: unused }, access, '23514');
    const restored = await rpc('set_master_archived', argumentsFor(false, current.version), access);
    insist(restored.ok && Number(restored.data) === Number(current.version) + 1, 'master_restore_increments_version', restored);
    await post(f, 'period_close', 'period_close', { start_date: '2026-12-04', end_date: '2026-12-04', reason: 'HTTP close', confirmation: 'CLOSE 2026-12-04 2026-12-04' }, access);
    await rejectCommand(f, 'closed_period_new_expense_denied', 'expense', money(1), access, 'P0001', /closed/);
    await post(f, 'capital', 'owner_contribution', money(10000000), access);
    await post(f, 'period_reopen', 'period_reopen', { start_date: '2026-12-04', end_date: '2026-12-04', reason: 'HTTP reopen', confirmation: 'REOPEN 2026-12-04 2026-12-04' }, access);
    f.lifecycleComplete = true; await save();
  } else emit('master_and_period_lifecycle', 'PREVIOUSLY_PASSED');
  const membership = { p_business_id: f.business, p_user_id: b.session.user.id, p_role: 'member', p_active: true };
  insist((await rpc('set_business_member', membership, access)).ok, 'golden_member_added');
  try {
    const sensitive = await rpc('cloud_report', { p_business_id: f.business, p_report: 'balance_sheet' }, b.session.access_token);
    insist(denied(sensitive) && errorCode(sensitive) === '42501', 'member_sensitive_report_denied', sensitive);
    const allowed = await rpc('cloud_report', { p_business_id: f.business, p_report: 'sales_summary', p_end: '2026-12-04' }, b.session.access_token);
    insist(allowed.ok && allowed.data?.data?.net_sales_minor === '960000', 'member_sales_report_allowed', allowed);
    insist((await rpc('set_business_member', { ...membership, p_active: false }, access)).ok, 'golden_member_revoked');
    const committed = await rpc('post_command', { business_id: f.business, operation_id: f.commands.setup.operation, command: 'setup', payload: { name: 'Cash' } }, b.session.access_token);
    insist(denied(committed) && errorCode(committed) === '42501', 'revoked_member_committed_retry_denied', committed);
    const report = await rpc('cloud_report', { p_business_id: f.business, p_report: 'sales_summary' }, b.session.access_token);
    insist(denied(report) && errorCode(report) === '42501', 'revoked_same_jwt_report_denied', report);
    const hidden = await rows('operations', f.business, b.session.access_token);
    insist(hidden.length === 0, 'revoked_same_jwt_operations_hidden');
  } finally { insist((await rpc('set_business_member', { ...membership, p_active: false }, access)).ok, 'golden_member_left_inactive'); }
}
try {
  if (!origin || !key || !privatePath || !isAbsolute(privatePath) || new URL(origin).origin !== origin || !origin.startsWith('https://')) throw new Error('invalid_configuration');
  const location = relative(resolve('.'), resolve(privatePath));
  if (!location.startsWith('..') && !isAbsolute(location)) throw new Error('private_state_must_be_outside_repository');
  if (!key.startsWith('sb_publishable_')) throw new Error('publishable_key_required');
  try { state = JSON.parse(await readFile(privatePath, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw new Error('private_state_invalid'); state = { origin, accounts: {} }; }
  if (state.origin !== origin) throw new Error('project_state_mismatch');
  if (command === 'signup') await signup();
  else if (command === 'resend-signup') await resendSignup();
  else if (command === 'auth') await auth();
  else if (command === 'capture-expiry') await captureExpiry();
  else if (command === 'expiry') await expiredToken();
  else if (command === 'run') await run();
  else if (command === 'storage-diagnostics') {
    if (process.env.CLOUD_HTTP_STAGE !== 'ready') emit('storage_diagnostics', 'BLOCKED', undefined, 'deployment_ready_required');
    else await storageDiagnostics();
  }
  else if (command === 'financial') {
    if (process.env.CLOUD_HTTP_STAGE !== 'ready') emit('financial_acceptance', 'BLOCKED', undefined, 'deployment_ready_required');
    else await auth('financial');
  }
  else if (command === 'recover') await recovery();
  else if (command === 'verify-recovery') await recovery(true);
  else if (command === 'status') {
    for (const label of ['a', 'b']) { const account = state.accounts[label]; emit(`account_${label}`, !account ? 'MISSING' : account.serverConfirmed ? 'SERVER_CONFIRMATION_VERIFIED' : account.signupAccepted ? (account.confirmationPending ? 'CONFIRMATION_PENDING_UNVERIFIED' : 'SIGNUP_ACCEPTED') : 'BLOCKED', account?.signupStatus ? { status: account.signupStatus } : undefined, account?.signupCode); }
    await baseline();
  } else throw new Error('invalid_command');
} catch (error) {
  const safe = ['acceptance_failed', 'invalid_account', 'email_required', 'manual_otp_required', 'invalid_configuration', 'private_state_must_be_outside_repository', 'publishable_key_required', 'private_state_invalid', 'project_state_mismatch', 'invalid_command'];
  emit('runner', 'FAIL', undefined, safe.includes(error.message) ? error.message : 'transport_or_private_state_error');
  process.exitCode = 1;
}
