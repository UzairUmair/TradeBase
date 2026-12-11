const gateway = 'tradebase-attachments-gateway';
const download = '/functions/v1/download-private-attachment';
const finalize = '/rest/v1/rpc/finalize_attachment';
const metadata = '/rest/v1/attachment_metadata';
const reserve = '/rest/v1/rpc/reserve_gateway_attachment';
const archive = '/rest/v1/rpc/archive_attachment';
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const uuidPattern = new RegExp(`^${uuid}$`);
const uploadPath = new RegExp(`^/storage/v1/object/${gateway}/(v1/${uuid}/${uuid})$`);
const gatewayKey = new RegExp(`^v1/${uuid}/${uuid}$`);
const legacyKey = new RegExp(`^${uuid}/[a-z_]+/${uuid}/${uuid}$`);
const mimes = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
const maxBytes = 10 * 1024 * 1024;
const privateHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'X-Content-Type-Options': 'nosniff',
};

function failure(status, error) {
  return Response.json({ error }, { status, headers: privateHeaders });
}

function contentType(request) {
  return request.headers.get('content-type')?.split(';')[0].trim();
}

function deviceScope(request) {
  const id = request.headers.get('x-tradebase-device-id');
  const generation = request.headers.get('x-tradebase-device-generation');
  if (id === null && generation === null) return undefined;
  if (!id || !uuidPattern.test(id) || !/^[1-9][0-9]*$/.test(generation) || !Number.isSafeInteger(Number(generation))) return null;
  return { id, generation: Number(generation) };
}

async function readBounded(request, limit) {
  const length = request.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) return null;
  if (!request.body || request.signal.aborted) return null;
  const reader = request.body.getReader();
  const buffer = new Uint8Array(limit);
  let offset = 0;
  try {
    while (!request.signal.aborted) {
      const { done, value } = await reader.read();
      if (done) return buffer.subarray(0, offset);
      if (value.length > limit - offset) return null;
      buffer.set(value, offset);
      offset += value.length;
    }
    return null;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function attachmentGrant(row) {
  if (!row) return null;
  const pathAllowed = row.bucket_id === gateway
    ? gatewayKey.test(row.object_path)
    : row.bucket_id === 'tradebase-attachments' && legacyKey.test(row.object_path);
  const size = Number(row.size_bytes);
  if (!pathAllowed || typeof row.name !== 'string' || !mimes.has(row.mime_type)
    || !Number.isSafeInteger(size) || size < 1 || size > maxBytes
    || typeof row.expected_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(row.expected_sha256)) {
    throw new Error('invalid_attachment_metadata');
  }
  return { path: row.object_path, name: row.name, mime: row.mime_type, size, sha: row.expected_sha256 };
}

function magicMatches(bytes, mime) {
  const startsAt = (offset, prefix) => prefix.every((value, index) => bytes[offset + index] === value);
  switch (mime) {
    case 'image/png': return startsAt(0, [137, 80, 78, 71, 13, 10, 26, 10]);
    case 'image/jpeg': return startsAt(0, [255, 216, 255]);
    case 'image/webp': return startsAt(0, [82, 73, 70, 70]) && startsAt(8, [87, 69, 66, 80]);
    case 'application/pdf': return startsAt(0, [37, 80, 68, 70, 45]);
    default: return false;
  }
}

function hex(bytes) {
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function objectMatches(object, grant) {
  return object?.size === grant.size && object.httpMetadata?.contentType === grant.mime
    && object.checksums?.sha256 instanceof ArrayBuffer && hex(object.checksums.sha256) === grant.sha;
}

async function upload(request, bucket, access, key, scope) {
  if (request.headers.get('x-upsert') !== 'false') return failure(400, 'invalid_request');
  const authorize = async () => attachmentGrant(await access.attachmentUploadGrant(key, scope));
  const grant = await authorize();
  if (!grant || grant.path !== key) return failure(403, 'attachment_unavailable');
  const length = request.headers.get('content-length');
  if (contentType(request) !== grant.mime || (length !== null && Number(length) !== grant.size)) {
    return failure(400, 'attachment_integrity_failed');
  }
  const bytes = await readBounded(request, grant.size);
  if (!bytes || bytes.length !== grant.size || !magicMatches(bytes, grant.mime)
    || hex(await crypto.subtle.digest('SHA-256', bytes)) !== grant.sha) {
    return failure(400, 'attachment_integrity_failed');
  }
  if (JSON.stringify(await authorize()) !== JSON.stringify(grant)) return failure(403, 'attachment_unavailable');
  const object = await bucket.put(key, bytes, {
    onlyIf: new Headers({ 'If-None-Match': '*' }),
    httpMetadata: { contentType: grant.mime },
    sha256: grant.sha,
  });
  if (!object) return failure(409, 'attachment_already_exists');
  if (!objectMatches(object, grant)) return failure(502, 'attachment_integrity_failed');
  return Response.json({ Key: key }, { headers: privateHeaders });
}

async function readJson(request, limit) {
  if (contentType(request) !== 'application/json') return null;
  const data = await readBounded(request, limit);
  if (!data) return null;
  try {
    const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
    return input && typeof input === 'object' && !Array.isArray(input) ? input : null;
  } catch {
    return null;
  }
}

async function lookupIds(request, rpc) {
  const input = await readJson(request, 1024);
  const prefix = rpc ? 'p_' : '';
  if (!input || Object.keys(input).sort().join(',') !== `${prefix}attachment_id,${prefix}business_id`) return null;
  const ids = [input[`${prefix}business_id`], input[`${prefix}attachment_id`]];
  return ids.every(id => typeof id === 'string' && uuidPattern.test(id)) ? ids : null;
}

async function createMetadata(request, access, scope) {
  const input = await readJson(request, 4096);
  if (!input || Object.keys(input).sort().join(',') !== 'actor_user_id,business_id,entity_id,entity_type,expected_sha256,id,mime_type,name,size_bytes'
    || ![input.id, input.business_id, input.entity_id, input.actor_user_id].every(id => typeof id === 'string' && uuidPattern.test(id))
    || !['businesses', 'customers', 'suppliers', 'warehouses', 'catalog_items', 'financial_documents', 'payments'].includes(input.entity_type)
    || typeof input.name !== 'string' || input.name.length < 1 || input.name.length > 180 || /[\x00-\x1f/\\]/.test(input.name)
    || !mimes.has(input.mime_type) || !Number.isSafeInteger(input.size_bytes) || input.size_bytes < 1 || input.size_bytes > maxBytes
    || typeof input.expected_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(input.expected_sha256)) return failure(400, 'invalid_request');
  const ext = input.name.split('.').at(-1).toLowerCase();
  const extensions = { 'image/png': ['png'], 'image/jpeg': ['jpg', 'jpeg'], 'image/webp': ['webp'], 'application/pdf': ['pdf'] };
  if (!extensions[input.mime_type].includes(ext)) return failure(400, 'attachment_integrity_failed');
  await access.invokeFile('metadata_create', input, scope);
  return new Response(null, { status: 201, headers: privateHeaders });
}

/** The caller applies its authentication and CORS headers for all routes. */
export async function handleFiles(request, env, access) {
  const url = new URL(request.url);
  const key = uploadPath.exec(url.pathname)?.[1];
  const metadataWrite = url.pathname === metadata && request.method === 'POST';
  const fileRpc = url.pathname === reserve || url.pathname === archive;
  if (!key && !metadataWrite && !fileRpc && url.pathname !== download && url.pathname !== finalize) return null;
  if (request.method !== 'POST') return failure(405, 'method_not_allowed');
  const scope = deviceScope(request);
  if (scope === null || request.headers.has('range')
    || (metadataWrite ? url.search !== '?on_conflict=business_id,id' : Boolean(url.search))) return failure(400, 'invalid_request');
  if (metadataWrite) return createMetadata(request, access, scope);
  if (fileRpc) {
    const ids = await lookupIds(request, true);
    if (!ids) return failure(400, 'invalid_request');
    const operation = url.pathname === reserve ? 'reserve' : 'archive';
    const result = await access.invokeFile(operation, { p_business_id: ids[0], p_attachment_id: ids[1] }, scope);
    return operation === 'reserve' ? Response.json(result, { headers: privateHeaders })
      : new Response(null, { status: 204, headers: privateHeaders });
  }
  const bucket = env.TRADEBASE_FILES;
  if (!bucket) return failure(503, 'attachment_storage_unavailable');
  if (key) return upload(request, bucket, access, key, scope);

  const finalizing = url.pathname === finalize;
  const ids = await lookupIds(request, finalizing);
  if (!ids) return failure(400, 'invalid_request');
  const authorize = async () => attachmentGrant(await access.attachmentDownloadGrant(...ids));
  const grant = await authorize();
  if (!grant) return failure(403, 'attachment_unavailable');
  const object = finalizing ? await bucket.head(grant.path) : await bucket.get(grant.path);
  if (!object) return failure(404, 'attachment_bytes_unavailable');
  let body = object.body;
  const verifyImportedBytes = !finalizing && legacyKey.test(grant.path)
    && object.size === grant.size && object.httpMetadata?.contentType === grant.mime
    && object.checksums?.sha256 == null;
  if (verifyImportedBytes) {
    const bytes = await readBounded({ body, headers: new Headers(), signal: request.signal }, grant.size);
    if (!bytes || bytes.length !== grant.size || hex(await crypto.subtle.digest('SHA-256', bytes)) !== grant.sha) {
      return failure(502, 'attachment_integrity_failed');
    }
    body = bytes;
  } else if (!objectMatches(object, grant)) {
    await object.body?.cancel();
    return failure(502, 'attachment_integrity_failed');
  }
  if (finalizing) {
    await access.finalizeAttachment(...ids, grant.path, grant.sha, scope);
    return new Response(null, { status: 204, headers: privateHeaders });
  }
  if (JSON.stringify(await authorize()) !== JSON.stringify(grant)) {
    if (body instanceof ReadableStream) await body.cancel();
    return failure(403, 'attachment_unavailable');
  }
  const filename = grant.name.replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 180) || 'attachment';
  return new Response(body, {
    headers: {
      ...privateHeaders,
      'Content-Type': grant.mime,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(grant.size),
      'X-Content-SHA256': grant.sha,
    },
  });
}
