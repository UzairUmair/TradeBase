/// <reference types="jest" />
import { attachmentHash } from '@/services/attachmentValidation';
import { AttachmentTransfers } from './transfer';
import { type AttachmentMetadata, type Transfer, type TransferFiles, type TransferStore, TransferError, objectPath } from './types';

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
  digest: async (_algorithm: string, input: ArrayBuffer) => {
    const bytes = jest.requireActual('node:crypto').createHash('sha256').update(new Uint8Array(input)).digest();
    return Uint8Array.from(bytes).buffer;
  },
}));

const actor = 'a7000000-0000-0000-0000-000000000001';
const other = 'a7000000-0000-0000-0000-000000000002';
const pdf = Uint8Array.from([37,80,68,70,45,49,46,55]);
const response = (body: unknown, status = 200, bytes: Uint8Array = pdf): Response => ({
  ok: status >= 200 && status < 300, status, json: async () => body,
  headers: { get: (key: string) => key === 'content-type' ? 'application/pdf' : key === 'content-length' ? String(bytes.length) : null },
  arrayBuffer: async () => bytes.slice().buffer,
}) as Response;

async function fixture() {
  const input: AttachmentMetadata = { id: 'd7000000-0000-0000-0000-000000000001', business_id: 'b7000000-0000-0000-0000-000000000001',
    entity_id: 'b7000000-0000-0000-0000-000000000001', entity_type: 'businesses', actor_user_id: actor,
    name: 'synthetic.pdf', mime_type: 'application/pdf', size_bytes: pdf.length, expected_sha256: await attachmentHash(pdf) };
  const persisted = new Map<string,Transfer>();
  const store: TransferStore = { get: async id => persisted.has(id) ? JSON.parse(JSON.stringify(persisted.get(id))) : null,
    put: async row => { persisted.set(row.id,JSON.parse(JSON.stringify(row))); }, list: async () => [...persisted.values()].map(row => JSON.parse(JSON.stringify(row))) };
  const staging = new Map<string,Uint8Array>(); const active = new Map<string,Uint8Array>();
  let source = pdf; let stagedCorrupt = false;
  const files: TransferFiles = { readSource: async () => source, stage: async (key,bytes) => { staging.set(key,stagedCorrupt ? Uint8Array.from([...bytes.slice(0,-1),0]) : bytes.slice()); },
    readStage: async key => staging.get(key)!, activate: async key => { active.set(key,staging.get(key)!); staging.delete(key); },
    discardStage: async key => { staging.delete(key); }, readActive: async key => active.get(key)! };
  let object: Uint8Array | null = null; let denied = false; let loseUploadResponse = false; let finalizations = 0;
  let current = true;
  const request = Object.assign(jest.fn(async (path: string, init: RequestInit, expectedActor: string) => {
    if (expectedActor !== actor || denied) return response({},403);
    if (path.includes('/rpc/finalize_attachment')) { finalizations++; return response({}); }
    if (path.includes('/rpc/archive_attachment')) return response({});
    if (path.includes('/rpc/reserve_gateway_attachment')) return response([{bucket_id:'tradebase-attachments-gateway',object_path:`v1/${input.business_id}/${input.id}`}]);
    if (path.startsWith('/rest/v1/attachment_metadata')) return response(init.method === 'GET' ? [{...input,status:'client_verified'}] : {});
    if (path === '/functions/v1/download-private-attachment') return object ? response({},200,object) : response({},404);
    if (object) return response({},409);
    object = new Uint8Array(init.body as ArrayBuffer).slice();
    if (loseUploadResponse) throw new Error('connection lost after server commit');
    return response({},200);
  }), { assertCurrent: () => { if (!current) throw new TransferError('permission'); } });
  const make = () => new AttachmentTransfers('https://synthetic.invalid',actor,store,files,request);
  return { input, store, files, request, persisted, staging, active, make, finalizations: () => finalizations,
    setObject: (value: Uint8Array | null) => { object = value; }, deny: (value: boolean) => { denied = value; },
    changeAccount: () => { current = false; }, corruptStage: () => { stagedCorrupt = true; }, changeSource: () => { source = new Uint8Array(pdf.length); }, loseResponse: () => { loseUploadResponse = true; } };
}

test('explicit upload verifies returned bytes, persists stable ID and survives a new adapter', async () => {
  const f = await fixture(); const adapter = f.make();
  await adapter.enqueue(f.input,'local-content-hash'); expect(f.request).not.toHaveBeenCalled();
  const result = await adapter.run(f.input.id);
  expect(result.status).toBe('client_verified'); expect(result.object_path).toBe(objectPath(f.input));
  expect(f.finalizations()).toBe(1); expect(await f.make().read(f.input.id)).toEqual(pdf);
  const upload = f.request.mock.calls.find(([,init]) => init.method === 'POST' && init.headers && 'x-upsert' in init.headers)!;
  expect(upload[1].headers).toEqual({ 'Content-Type': 'application/pdf', 'x-upsert': 'false' });
});
test('lost upload response is durably failed and reconciles by GET without uploading twice', async () => {
  const f = await fixture(); await f.make().enqueue(f.input,'source'); f.loseResponse();
  await expect(f.make().run(f.input.id)).rejects.toThrow();
  expect((await f.store.get(f.input.id))?.status).toBe('failed');
  expect((await f.make().run(f.input.id)).status).toBe('client_verified');
  expect(f.request.mock.calls.filter(([path,init]) => path.startsWith('/storage/') && init.method === 'POST')).toHaveLength(1);
});
test('interrupted in-flight state recovers to pending without any network and keeps identity', async () => {
  const f = await fixture(); const row = await f.make().enqueue(f.input,'source'); row.status = 'uploading'; await f.store.put(row);
  const recovered = await f.make().recover(); expect(recovered[0].status).toBe('upload_pending');
  expect(recovered[0].id).toBe(row.id); expect(f.request).not.toHaveBeenCalled();
});
test('permission failure retains pending work for explicit retry after access returns', async () => {
  const f = await fixture(); await f.make().enqueue(f.input,'source'); f.deny(true);
  await expect(f.make().run(f.input.id)).rejects.toThrow('access denied');
  expect((await f.store.get(f.input.id))?.failure).toBe('permission'); f.deny(false);
  expect((await f.make().run(f.input.id)).status).toBe('client_verified');
});
test('existing object with wrong hash is a collision and never overwritten or finalized', async () => {
  const f = await fixture(); await f.make().enqueue(f.input,'source'); f.setObject(Uint8Array.from([...pdf.slice(0,-1),0]));
  await expect(f.make().run(f.input.id)).rejects.toThrow('do not match');
  expect(f.finalizations()).toBe(0); expect(f.active.size).toBe(0);
  expect(f.request.mock.calls.some(([path,init]) => path.startsWith('/storage/') && init.method === 'POST')).toBe(false);
});
test('download corruption in stage is never activated or exposed', async () => {
  const f = await fixture(); await f.make().enqueue(f.input,null); f.setObject(pdf); f.corruptStage();
  await expect(f.make().run(f.input.id)).rejects.toThrow('do not match');
  expect(f.active.size).toBe(0); expect(f.staging.size).toBe(0); await expect(f.make().read(f.input.id)).rejects.toThrow();
});
test('source mutation, metadata mutation and wrong actor cannot silently rebind an attachment', async () => {
  const f = await fixture(); await f.make().enqueue(f.input,'source');
  await expect(f.make().enqueue({...f.input,name:'changed.pdf'},'source')).rejects.toThrow();
  f.changeSource(); await expect(f.make().run(f.input.id)).rejects.toThrow('do not match');
  const foreign = new AttachmentTransfers('https://synthetic.invalid',other,f.store,f.files,f.request);
  await expect(foreign.run(f.input.id)).rejects.toThrow('access denied');
});
test('archive is durable, prevents restart upload and hides locally available bytes', async () => {
  const f = await fixture(); await f.make().enqueue(f.input,'source'); await f.make().run(f.input.id); await f.make().archive(f.input.id);
  f.request.mockClear(); expect((await f.make().run(f.input.id)).status).toBe('archived');
  expect(f.request).not.toHaveBeenCalled(); await expect(f.make().read(f.input.id)).rejects.toThrow();
});
test('download supports a different member while preserving the original uploader metadata', async () => {
  const f = await fixture(); f.input.actor_user_id = other; f.setObject(pdf);
  await f.make().enqueue(f.input,null); await f.make().run(f.input.id);
  expect(await f.make().read(f.input.id)).toEqual(pdf);
});
test('invalid path, oversized size and MIME mismatch are rejected before enqueue', async () => {
  const f = await fixture();
  await expect(f.make().enqueue({...f.input,id:'../unsafe'},'source')).rejects.toThrow();
  await expect(f.make().enqueue({...f.input,size_bytes:10485761},'source')).rejects.toThrow();
  await expect(f.make().enqueue({...f.input,mime_type:'image/png'},'source')).rejects.toThrow();
  expect(f.request).not.toHaveBeenCalled();
});
test('gateway errors never trigger a legacy download or an upload fallback', async () => {
  const f = await fixture(); await f.make().enqueue(f.input,'source');
  const original = f.request.getMockImplementation()!;
  let missing = true;
  f.request.mockImplementation(async (path,init,expectedActor) => {
    if (missing && path === '/functions/v1/download-private-attachment') {
      missing = false; return response({error:'unavailable'},503);
    }
    return original(path,init,expectedActor);
  });
  await expect(f.make().run(f.input.id)).rejects.toThrow('transfer failed');
  expect(f.request.mock.calls.some(([path]) => path.startsWith('/storage/'))).toBe(false);
  expect((await f.make().run(f.input.id)).status).toBe('client_verified');
});
test('gateway request uses metadata IDs and a server reservation controls the upload location', async () => {
  const f = await fixture(); await f.make().enqueue(f.input,'source'); await f.make().run(f.input.id);
  const reads = f.request.mock.calls.filter(([path]) => path === '/functions/v1/download-private-attachment');
  expect(reads).toHaveLength(2);
  for (const [, init] of reads) expect(JSON.parse(init.body as string)).toEqual({business_id:f.input.business_id,attachment_id:f.input.id});
  expect(f.request.mock.calls.some(([path]) => path.includes('/authenticated/'))).toBe(false);
  expect(f.request.mock.calls.some(([path]) => path === `/storage/v1/object/tradebase-attachments-gateway/v1/${f.input.business_id}/${f.input.id}`)).toBe(true);
});
test('malformed or legacy server location is rejected before any byte request', async () => {
  const f = await fixture(); await f.make().enqueue(f.input,'source');
  const original = f.request.getMockImplementation()!;
  f.request.mockImplementation(async (path,init,actor) => path.includes('/rpc/reserve_gateway_attachment') ? response([{bucket_id:'tradebase-attachments',object_path:objectPath(f.input)}]) : original(path,init,actor));
  await expect(f.make().run(f.input.id)).rejects.toThrow('do not match');
  expect(f.request.mock.calls.some(([path]) => path.startsWith('/storage/') || path.startsWith('/functions/'))).toBe(false);
});
test('a retained adapter cannot expose cached bytes after logout, opt-out or account change', async () => {
  const f = await fixture(); const adapter = f.make();
  await adapter.enqueue(f.input,'source'); await adapter.run(f.input.id);
  expect(await adapter.read(f.input.id)).toEqual(pdf);
  f.request.mockClear(); f.changeAccount();
  await expect(adapter.read(f.input.id)).rejects.toThrow('access denied');
  await expect(adapter.run(f.input.id)).rejects.toThrow('access denied');
  expect(f.request).not.toHaveBeenCalled();
});
test('account change while cached bytes are being read prevents returning those bytes', async () => {
  const f = await fixture(); const adapter = f.make();
  await adapter.enqueue(f.input,'source'); await adapter.run(f.input.id);
  const original = f.files.readActive;
  f.files.readActive = async key => { const bytes = await original(key); f.changeAccount(); return bytes; };
  await expect(adapter.read(f.input.id)).rejects.toThrow('access denied');
});
