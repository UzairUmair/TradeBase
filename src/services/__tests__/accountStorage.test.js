import { beforeEach, expect, jest, test } from '@jest/globals';

jest.mock('@/database/client', () => {
  let current = null;
  return {
    __setScope: scope => { current = scope; },
    requireAccountScope: () => { if (!current) throw new Error('Account locked'); return current; },
    assertAccountScope: scope => { if (current?.generation !== scope.generation) throw new Error('Account changed'); },
  };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID(), CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (_, text) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex') }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('expo-sharing', () => ({}));
jest.mock('expo-file-system', () => {
  const files = new Map();
  let gate = null;
  const uri = parts => parts.map(part => typeof part === 'string' ? part : part.uri).join('/');
  class Directory {
    constructor(...parts) { this.uri = uri(parts); }
    create() {}
    list() { return [...files.keys()].filter(key => key.startsWith(`${this.uri}/`) && !key.slice(this.uri.length + 1).includes('/')).map(key => new File(key)); }
  }
  class File {
    constructor(...parts) { this.uri = uri(parts); }
    get parentDirectory() { return new Directory(this.uri.slice(0, this.uri.lastIndexOf('/'))); }
    get exists() { return files.has(this.uri); }
    get name() { return this.uri.slice(this.uri.lastIndexOf('/') + 1); }
    get size() { return files.get(this.uri)?.length ?? 0; }
    get creationTime() { return [...files.keys()].indexOf(this.uri); }
    create() { files.set(this.uri, new Uint8Array()); }
    async write(bytes) { files.set(this.uri, bytes.slice()); }
    async bytes() { const saved = files.get(this.uri)?.slice(); if (gate) await gate; return saved; }
    async move(destination) { files.set(destination.uri, files.get(this.uri)); files.delete(this.uri); this.uri = destination.uri; }
    delete() { files.delete(this.uri); }
  }
  return { Directory, File, Paths: { document: new Directory('documents'), cache: new Directory('cache') }, __files: files, __gate: value => { gate = value; } };
});

const client = require('@/database/client');
const fs = require('expo-file-system');
const attachments = require('../attachmentStorage');
const recovery = require('../fileTransport');
const a = { storageKey: 'project-account-a', generation: 1 };
const b = { storageKey: 'project-account-b', generation: 2 };
const key = 'a'.repeat(64);
beforeEach(() => { fs.__files.clear(); fs.__gate(null); client.__setScope(null); });

test('attachment and recovery access fail closed without account scope', async () => {
  await expect(attachments.readAttachmentBytes(key)).rejects.toThrow('locked');
  await expect(attachments.storeAttachmentBytes(key, new Uint8Array([1]))).rejects.toThrow('locked');
  await expect(recovery.loadLatestRecoverySnapshot()).rejects.toThrow('locked');
  await expect(recovery.retainRecoverySnapshot(new Uint8Array([1]))).rejects.toThrow('locked');
  expect(fs.__files.size).toBe(0);
});

test('same content keys and recovery names cannot resolve across accounts or fall back to legacy files', async () => {
  fs.__files.set(`documents/tradebase-attachments/${key}`, new Uint8Array([99]));
  fs.__files.set('documents/tradebase-recovery-old.tbworkspace', new Uint8Array([99]));
  client.__setScope(a);
  await expect(attachments.readAttachmentBytes(key)).rejects.toThrow('missing');
  expect(await recovery.loadLatestRecoverySnapshot()).toBeNull();
  await attachments.storeAttachmentBytes(key, new Uint8Array([1]));
  const location = await recovery.retainRecoverySnapshot(new Uint8Array([11]));
  expect(location).toContain('/tradebase-accounts/project-account-a/recovery/');
  client.__setScope(b);
  await expect(attachments.readAttachmentBytes(key)).rejects.toThrow('missing');
  expect(await recovery.loadLatestRecoverySnapshot()).toBeNull();
  await attachments.storeAttachmentBytes(key, new Uint8Array([2]));
  await recovery.retainRecoverySnapshot(new Uint8Array([22]));
  expect(await attachments.readAttachmentBytes(key)).toEqual(new Uint8Array([2]));
  client.__setScope(a);
  expect(await attachments.readAttachmentBytes(key)).toEqual(new Uint8Array([1]));
  expect((await recovery.loadLatestRecoverySnapshot()).bytes).toEqual(new Uint8Array([11]));
});

test('pending attachment reads reject results after account changes', async () => {
  client.__setScope(a);
  await attachments.storeAttachmentBytes(key, new Uint8Array([1]));
  let release;
  fs.__gate(new Promise(resolve => { release = resolve; }));
  const read = attachments.readAttachmentBytes(key);
  client.__setScope(b); release();
  await expect(read).rejects.toThrow('changed');
});
