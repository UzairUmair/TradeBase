/// <reference types="jest" />
import { createAttachmentTransport, type AttachmentAuthClient } from './authTransport';
import type { CloudAccountScope } from '../client';

const actor = 'a7000000-0000-0000-0000-000000000001';
const scope: CloudAccountScope = {url:'https://synthetic.invalid',userId:actor,revision:1};
const path = '/storage/v1/object/tradebase-attachments/b7000000-0000-0000-0000-000000000001/businesses/b7000000-0000-0000-0000-000000000001/d7000000-0000-0000-0000-000000000001';
function fixture() {
  let account = {...scope}; let optedIn = true;
  const request = jest.fn(async (_scope: CloudAccountScope,_path: string,_init: RequestInit) => ({status:409,ok:false}) as Response);
  const client: AttachmentAuthClient = {
    captureAccount: () => ({...account}),
    assertAccount: expected => { if (!optedIn || expected.url!==account.url || expected.userId!==account.userId || expected.revision!==account.revision) throw new Error('private auth detail'); },
    requestAuthorized: request,
  };
  return {client,request,change: () => { account={...account,revision:account.revision+1}; },optOut: () => { optedIn=false; }};
}
test('delegates bytes to the existing scoped client and preserves duplicate HTTP status', async () => {
  const f=fixture(); const send=createAttachmentTransport(f.client); const body=new Uint8Array([1,2]).buffer;
  expect((await send(path,{method:'POST',headers:{'x-upsert':'false','Content-Type':'application/pdf'},body},actor)).status).toBe(409);
  expect(f.request).toHaveBeenCalledTimes(1);
  const [account,target,init]=f.request.mock.calls[0];
  expect(account).toEqual(scope); expect(target).toBe(path); expect(init.body).toBe(body); expect(init.redirect).toBe('error');
});
test('account switch and opt-out prevent any transport call', async () => {
  for (const cancel of ['change','optOut'] as const) {
    const f=fixture(); const send=createAttachmentTransport(f.client); f[cancel]();
    await expect(send(path,{method:'POST',headers:{'x-upsert':'false'}},actor)).rejects.toThrow('access denied');
    expect(f.request).not.toHaveBeenCalled();
  }
});
test('rejects an account switch while the shared auth request is in flight', async () => {
  const f=fixture(); const send=createAttachmentTransport(f.client);
  f.request.mockImplementationOnce(async () => { f.change(); return {status:200,ok:true} as Response; });
  await expect(send(path,{method:'POST',headers:{'x-upsert':'false'}},actor)).rejects.toThrow('access denied');
});
test('rejects external origins, auth routes, credential overrides and mutable uploads', async () => {
  const f=fixture(); const send=createAttachmentTransport(f.client);
  for (const [target,init] of [
    ['https://foreign.invalid'+path,{method:'POST'}], ['/auth/v1/user',{method:'GET'}],
    [path,{method:'DELETE'}], [path,{method:'POST',headers:{'x-upsert':'true'}}],
    [path,{method:'POST',headers:{'x-upsert':'false',Authorization:'Bearer forbidden'}}],
    [path,{method:'POST',headers:{'x-upsert':'false',apikey:'forbidden'}}],
  ] as [string,RequestInit][]) await expect(send(target,init,actor)).rejects.toThrow('access denied');
  await expect(send(path,{method:'POST',headers:{'x-upsert':'false'}},'a7000000-0000-0000-0000-000000000002')).rejects.toThrow('access denied');
  expect(f.request).not.toHaveBeenCalled();
});
test('captures a copy and does not disclose raw transport failures', async () => {
  const f=fixture(); const captured={...scope}; const send=createAttachmentTransport(f.client,captured); captured.revision++;
  f.request.mockRejectedValueOnce(new Error('private token or URL'));
  await expect(send(path,{method:'POST',headers:{'x-upsert':'false'}},actor)).rejects.toThrow('transfer failed');
  expect(f.request.mock.calls[0][0]).toEqual(scope);
});
