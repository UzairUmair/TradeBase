import assert from 'node:assert/strict';
import test from 'node:test';
import { handleFiles } from './files.mjs';

const business = 'b1111111-1111-4111-8111-111111111111';
const attachment = 'a1111111-1111-4111-8111-111111111111';
const path = `v1/${business}/${attachment}`;
const origin = 'https://tradebase.invalid';
const content = new TextEncoder().encode('%PDF-1.7\n%%EOF\n');
const checksum = await crypto.subtle.digest('SHA-256', content);
const digest = Buffer.from(checksum).toString('hex');
const bucketId = 'tradebase-attachments-gateway';
const grant = {
  bucket_id: bucketId, object_path: path, name: 'Invoice.pdf', mime_type: 'application/pdf',
  size_bytes: String(content.length), expected_sha256: digest,
};

function fixture() {
  let stored;
  const calls = [];
  const access = {
    attachmentUploadGrant: async key => key === path ? grant : null,
    attachmentDownloadGrant: async (b, a) => b === business && a === attachment ? grant : null,
    finalizeAttachment: async (...args) => calls.push(args),
  };
  const env = {
    TRADEBASE_FILES: {
      put: async (key, bytes, options) => {
        assert.equal(key, path);
        assert.equal(options.onlyIf.get('if-none-match'), '*');
        assert.equal(options.sha256, digest);
        if (stored) return null;
        stored = { size: bytes.length, httpMetadata: options.httpMetadata, checksums: { sha256: checksum } };
        return stored;
      },
      head: async key => key === path ? stored : null,
      get: async key => key === path && stored ? { ...stored, body: new Response(content).body } : null,
    },
  };
  return { access, env, calls };
}

function upload(body = content, mime = grant.mime_type) {
  return new Request(`${origin}/storage/v1/object/${bucketId}/${path}`, {
    method: 'POST', headers: { 'content-type': mime, 'x-upsert': 'false' }, body,
  });
}

function request(action, ids) {
  const finalize = action === 'finalize';
  const route = finalize ? '/rest/v1/rpc/finalize_attachment' : '/functions/v1/download-private-attachment';
  return new Request(origin + route, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ids ?? (finalize
      ? { p_business_id: business, p_attachment_id: attachment }
      : { business_id: business, attachment_id: attachment })),
  });
}

test('private upload and interrupted response retry preserve one object and allow finalization', async () => {
  const { env, access, calls } = fixture();
  assert.equal((await handleFiles(request('download'), env, access)).status, 404);
  assert.equal((await handleFiles(upload(), env, access)).status, 200);
  assert.equal((await handleFiles(upload(), env, access)).status, 409);
  const downloaded = await handleFiles(request('download'), env, access);
  assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()), content);
  assert.equal(downloaded.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(downloaded.headers.get('x-content-sha256'), digest);
  assert.equal((await handleFiles(request('finalize'), env, access)).status, 204);
  assert.deepEqual(calls, [[business, attachment, path, digest, undefined]]);
});

test('rejects wrong business, malformed files and authorization changes during R2 download', async () => {
  const { env, access, calls } = fixture();
  assert.equal((await handleFiles(request('download', { business_id: attachment, attachment_id: attachment }), env, access)).status, 403);
  for (const body of [new Uint8Array(content.length), new Uint8Array(content.length + 1), content.slice(0, -1)]) {
    assert.equal((await handleFiles(upload(body), env, access)).status, 400);
  }
  assert.equal((await handleFiles(upload(content, 'image/png'), env, access)).status, 400);
  assert.equal((await handleFiles(request('finalize'), env, access)).status, 404);
  assert.equal(calls.length, 0);
  assert.equal((await handleFiles(upload(), env, access)).status, 200);
  let checks = 0;
  access.attachmentDownloadGrant = async () => ++checks === 1 ? grant : null;
  assert.equal((await handleFiles(request('download'), env, access)).status, 403);
});

test('does not return bytes or finalize if R2 checksum metadata differs', async () => {
  const { env, access, calls } = fixture();
  assert.equal((await handleFiles(upload(), env, access)).status, 200);
  const head = await env.TRADEBASE_FILES.head(path);
  head.checksums.sha256 = new ArrayBuffer(32);
  assert.equal((await handleFiles(request('download'), env, access)).status, 502);
  assert.equal((await handleFiles(request('finalize'), env, access)).status, 502);
  assert.deepEqual(calls, []);
});

test('verifies bytes for imported attachments without a native R2 SHA-256', async () => {
  const { env, access, calls } = fixture();
  const imported = { ...grant, bucket_id: 'tradebase-attachments', object_path: `${business}/customers/${business}/${attachment}` };
  access.attachmentDownloadGrant = async () => imported;
  let bytes = content;
  env.TRADEBASE_FILES.get = async key => {
    assert.equal(key, imported.object_path);
    return { size: content.length, httpMetadata: { contentType: imported.mime_type }, body: new Response(bytes).body };
  };
  const response = await handleFiles(request('download'), env, access);
  assert.equal(response.status, 200);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), content);
  for (const wrong of [new Uint8Array(content.length), new Uint8Array(content.length + 1)]) {
    bytes = wrong;
    assert.equal((await handleFiles(request('download'), env, access)).status, 502);
  }
  bytes = content;
  let checks = 0;
  access.attachmentDownloadGrant = async () => ++checks === 1 ? imported : null;
  assert.equal((await handleFiles(request('download'), env, access)).status, 403);
  assert.deepEqual(calls, []);
});

test('metadata reservations and mutations carry a complete bounded device scope', async () => {
  const { env, access } = fixture();
  const calls = [];
  access.invokeFile = async (...args) => { calls.push(args); };
  const metadata = {
    actor_user_id: business, business_id: business, entity_id: business, entity_type: 'businesses',
    expected_sha256: digest, id: attachment, mime_type: 'application/pdf', name: 'old-invoice.pdf', size_bytes: content.length,
  };
  const claim = { 'x-tradebase-device-id': business, 'x-tradebase-device-generation': '2' };
  const create = (body, scope) => new Request(origin + '/rest/v1/attachment_metadata?on_conflict=business_id,id', {
    method: 'POST', headers: { 'content-type': 'application/json', ...scope }, body: JSON.stringify(body),
  });
  assert.equal((await handleFiles(create(metadata, claim), env, access)).status, 201);
  assert.deepEqual(calls, [['metadata_create', metadata, { id: business, generation: 2 }]]);
  assert.equal((await handleFiles(create(metadata, { 'x-tradebase-device-id': business }), env, access)).status, 400);
  assert.equal((await handleFiles(create({ ...metadata, name: 'old-invoice.png' }, claim), env, access)).status, 400);
  assert.equal(calls.length, 1);
});
