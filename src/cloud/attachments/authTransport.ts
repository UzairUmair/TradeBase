import type { CloudAccountScope } from '../client';
import { assertUuid, TransferError, type AuthorizedRequest } from './types';

/** Implemented by the application's existing CloudAuthClient. No token access is exposed. */
export interface AttachmentAuthClient {
  captureAccount(): CloudAccountScope;
  assertAccount(scope: CloudAccountScope): void;
  requestAuthorized(scope: CloudAccountScope, path: string, init: RequestInit): Promise<Response>;
}
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const object = `${uuid}/(?:businesses|customers|suppliers|warehouses|catalog_items|financial_documents|payments)/${uuid}/${uuid}`;
const download = new RegExp(`^/storage/v1/object/authenticated/tradebase-attachments/${object}$`);
const upload = new RegExp(`^/storage/v1/object/tradebase-attachments/${object}$`);
const metadataRead = new RegExp(`^/rest/v1/attachment_metadata\\?business_id=eq\\.${uuid}&id=eq\\.${uuid}&select=\\*$`);

/** Captures one account revision. Recreate after a deliberate sign-in/account change. */
export function createAttachmentTransport(client: AttachmentAuthClient, scope = client.captureAccount()): AuthorizedRequest {
  // Copy the scope so a caller cannot mutate the captured identity after construction.
  const account = { ...scope };
  assertUuid(account.userId);
  const check = () => {
    try { client.assertAccount(account); } catch { throw new TransferError('permission'); }
  };
  check();
  return async (path, init, expectedActor) => {
    if (expectedActor !== account.userId) throw new TransferError('permission');
    check();
    const method = init.method?.toUpperCase() ?? 'GET';
    const allowed = method === 'GET' ? download.test(path) || metadataRead.test(path) : method === 'POST' && (
      upload.test(path) || path === '/rest/v1/attachment_metadata?on_conflict=business_id,id' ||
      path === '/rest/v1/rpc/finalize_attachment' || path === '/rest/v1/rpc/archive_attachment');
    const headers = new Headers(init.headers);
    if (!allowed || headers.has('authorization') || headers.has('apikey') || (upload.test(path) && headers.get('x-upsert') !== 'false')) throw new TransferError('permission');
    try {
      // Auth client owns origin, API key, bearer token, refresh and generation checks.
      const response = await client.requestAuthorized(account, path, { ...init, method, headers, redirect: 'error' });
      check();
      return response;
    } catch (error) {
      check();
      if (error instanceof TransferError) throw error;
      throw new TransferError('transfer');
    }
  };
}
