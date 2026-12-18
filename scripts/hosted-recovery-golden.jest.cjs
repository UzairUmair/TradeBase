/* global jest, expect, afterAll, test */
'use strict';

// Explicitly opt in to creating a new synthetic business and attachment on
// the TradeBase Worker. Use two dedicated QA identities. See CLOUD_RECOVERY_LIVE.md.
jest.mock('expo-secure-store', () => {
  const keys = new Map();
  return { getItemAsync: async key => keys.get(key) ?? null, setItemAsync: async (key,value) => keys.set(key,value) };
});
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs'); const path = jest.requireActual('node:path'); const os = jest.requireActual('node:os');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tradebase-production-sync-')); const handles = [];
  let installation = 0;
  return { openDatabaseAsync: async name => {
    const native = new DatabaseSync(path.join(directory, `${installation}-${name}`)); handles.push(native);
    return { execAsync: async sql => native.exec(sql), runAsync: async (sql,...params) => native.prepare(sql).run(...params),
      getFirstAsync: async (sql,...params) => native.prepare(sql).get(...params) ?? null, getAllAsync: async (sql,...params) => native.prepare(sql).all(...params),
      closeAsync: async () => { if (native.isOpen) native.close(); }, withTransactionAsync: async work => { native.exec('BEGIN'); try { await work(); native.exec('COMMIT'); } catch (e) { native.exec('ROLLBACK'); throw e; } } };
  }, __installation: value => { installation=value; },
  __cleanup: () => { handles.forEach(db => { if (db.isOpen) db.close(); }); fs.rmSync(directory,{recursive:true,force:true}); } };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID(), CryptoDigestAlgorithm: { SHA256:'sha256' },
  digestStringAsync: async (_,text) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex'),
  digest: async (_,bytes) => Uint8Array.from(jest.requireActual('node:crypto').createHash('sha256').update(bytes).digest()).buffer,
  getRandomBytesAsync: async length => jest.requireActual('node:crypto').randomBytes(length) }));

const fs=require('node:fs'), path=require('node:path'), {randomUUID}=require('node:crypto');
const projectUrl='https://tradebase-pilot.uzairumair-uz-uz.workers.dev';
const db=require('../src/database/client');
const {createBusiness}=require('../src/services/businessService');
const {createOrUpdateParty,createOrUpdateCategory,createOrUpdateCatalogItem}=require('../src/services/masterDataService');
const {recordOwnerContribution}=require('../src/services/capitalService');
const {postPurchase}=require('../src/services/purchaseService');
const {postInvoice}=require('../src/services/invoiceService');
const {postPayment}=require('../src/services/paymentService');
const {postExpense}=require('../src/services/expenseService');
const {getFinancialReport}=require('../src/services/reportService');
const {createProductionAdapter}=require('../src/sync/productionAdapter');
const {SyncWorker}=require('../src/sync/worker');
const {createOutboxStore}=require('../src/sync/store');
const {createProductionPersistence}=require('../src/sync/productionPersistence');
const {createDocumentNumberReservations}=require('../src/sync/documentNumberReservations');
const {recoverSnapshot}=require('../src/sync/snapshotRecovery');
const {publishRecoveredWorkspace}=require('../src/sync/recoveredWorkspace');
const signal=new AbortController().signal;
const read=fn=>db.inReadTransaction(fn);
const configPath=process.env.TRADEBASE_HOSTED_QA_CONFIG;
const ownerFixture=process.env.TRADEBASE_HOSTED_QA_OWNER;
const foreignFixture=process.env.TRADEBASE_HOSTED_QA_FOREIGN;
if(process.env.TRADEBASE_RUN_HOSTED_GOLDEN!=='1'||![configPath,ownerFixture,foreignFixture].every(file=>file&&path.isAbsolute(file))||
  ownerFixture===foreignFixture) throw Error('Supply the explicit hosted QA opt-in and two separate fixture paths.');
const firebaseEnv=require('node:util').parseEnv(fs.readFileSync(configPath,'utf8'));

function post(url,body,token){
  const bytes=Buffer.from(JSON.stringify(body));
  return new Promise((resolve,reject)=>{
    const request=require('node:https').request(url,{method:'POST',headers:{
      'Content-Type':'application/json','Content-Length':bytes.length,...(token?{Authorization:'Bearer '+token}:{})},
    },response=>{
      const chunks=[];response.on('data',chunk=>chunks.push(chunk)); response.on('error',reject);
      response.on('end',()=>{
        let body=null;
        try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{}
        resolve({status:response.statusCode,body});
      });
    });
    request.setTimeout(12000,()=>request.destroy(Error('Hosted request timeout')));
    request.on('error',reject);
    request.end(bytes);
  });
}
async function login(fixture=ownerFixture){
  const qa=JSON.parse(fs.readFileSync(fixture,'utf8').replace(/^\uFEFF/,''));
  const sign=await post('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+encodeURIComponent(firebaseEnv.EXPO_PUBLIC_FIREBASE_API_KEY),
    {email:qa.email,password:qa.password,returnSecureToken:true});
  if(sign.status!==200)throw Error('Firebase QA sign-in '+sign.status);
  const exchange=await post(projectUrl+'/functions/v1/firebase-session',{action:'exchange'},sign.body.idToken);
  if(exchange.status!==200||exchange.body.user.id!==qa.accountId)throw Error('Hosted QA scope mismatch');
  return {id:qa.accountId,token:exchange.body.access_token};
}
afterAll(async()=>{await db.detachAccountDatabase();require('expo-sqlite').__cleanup();});
test('golden ledger through genuine Firebase, Worker and SQLite recovery',async()=>{
  if(firebaseEnv.EXPO_PUBLIC_FIREBASE_PROJECT_ID!=='tradebase-5a52c')throw Error('Unexpected Firebase project');
  const first=await login(), accountId=first.id;
  const foreign=await login(foreignFixture);
  expect(foreign.id).not.toBe(accountId);
  const businessOperation=randomUUID(), registrationId=randomUUID();
  const name='TradeBase hosted golden QA '+new Date().toISOString();
  const receipts=new Map();
  let businessId, firstFailure;
  const call=async(rpc,args)=>{
    const result=await post(projectUrl+'/rest/v1/rpc/'+rpc,args,first.token);
    if(result.status!==200)throw Error(rpc+' '+String(args.command??'')+' '+result.status+' '+String(result.body?.error??''));
    if(['sync_post_command','sync_post_reserved_document_v1'].includes(rpc)){
      const duplicate=await post(projectUrl+'/rest/v1/rpc/'+rpc,args,first.token);
      expect(duplicate.status).toBe(200);
      expect(duplicate.body).toEqual(result.body);
      receipts.set(args.operation_id,result.body);
    }
    return result.body;
  };
  businessId=await call('create_business',{p_name:name,p_currency_code:'PKR',p_operation_id:businessOperation});
  await db.openAccountDatabase(projectUrl,accountId);
  await createBusiness({id:businessId,operationId:businessOperation,name});
  expect(await call('sync_pilot_enrollment_status_v1',{p_business_id:businessId,p_registration_id:registrationId,
    p_initialization_operation_id:businessOperation})).toMatchObject({registrationAllowed:true});
  const register=await call('register_sync_device',{p_business_id:businessId,p_registration_id:registrationId,p_label:'TradeBase financial pilot'});
  expect(register.active).toBe(true);
  await db.inWriteTransaction(tx=>tx.runAsync(`INSERT INTO sync_device_authority(business_id,account_id,project_url,device_id,generation,state,verified_at)
    VALUES(?,?,?,?,1,'active',?)`,businessId,accountId,projectUrl,register.deviceId,new Date().toISOString()));
  const account={accountId,projectUrl};
  const adapter=createProductionAdapter({financialTermsV1:true,expenseRecoveryV1:true,scope:account,assertCurrent(){},
    eligibleBusinesses:async()=>[businessId],...createProductionPersistence(),request:(...args)=>call(...args).catch(e=>{firstFailure??=e;throw e;})});
  const drain=async()=>{
    await new SyncWorker(createOutboxStore(account),adapter,{now:()=>Date.now()+1000,random:()=>0,leaseId:randomUUID,maxOperations:24}).run();
    if(firstFailure)throw firstFailure;
    expect(await read(tx=>tx.getAllAsync("SELECT command_type,status,last_error_code FROM sync_outbox WHERE status<>'confirmed'"))).toEqual([]);
  };
  await drain();
  const ranges=createDocumentNumberReservations(account,call);
  await ranges.beginCutover(businessId);
  await ranges.replenish(businessId,signal);
  const cash=await read(tx=>tx.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1',businessId));
  const unit=await read(tx=>tx.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1',businessId));
  const customerId=await createOrUpdateParty(businessId,'customer',{name:'Synthetic golden buyer'});
  const supplierId=await createOrUpdateParty(businessId,'supplier',{name:'Synthetic golden supplier'});
  const product=await createOrUpdateCatalogItem(businessId,{itemType:'product',name:'Synthetic golden product',unitId:unit.id,
    tracksInventory:true,purchasePriceMinor:80000,retailPriceMinor:120000});
  const categoryId=await createOrUpdateCategory(businessId,{kind:'expense',name:'Synthetic operating costs'});
  const transactionDate=new Date().toISOString().slice(0,10);
  const ctx={businessId,transactionDate,financialAccountId:cash.id};
  const operations=Array.from({length:6},()=>randomUUID());
  await recordOwnerContribution({...ctx,operationId:operations[0],amountMinor:10000000});
  const purchase=await postPurchase({...ctx,operationId:operations[1],supplierId,items:[{catalogItemId:product,quantityMilli:100000,unitCostMinor:80000}]});
  const invoice=await postInvoice({...ctx,operationId:operations[2],customerId,items:[{catalogItemId:product,quantityMilli:10000,unitPriceMinor:120000}]});
  await postPayment({...ctx,operationId:operations[3],direction:'in',partyId:customerId,amountMinor:1200000,method:'cash',
    allocations:[{documentId:invoice.id,amountMinor:1200000}]});
  await postPayment({...ctx,operationId:operations[4],direction:'out',partyId:supplierId,amountMinor:2000000,method:'cash',
    allocations:[{documentId:purchase.id,amountMinor:2000000}]});
  const expense=await postExpense({...ctx,operationId:operations[5],categoryId,amountMinor:150000,title:'Synthetic operating expense',
    payee:'Synthetic payee',description:'Synthetic note'});
  const summarize=async()=>{
    const rep=await getFinancialReport(businessId,transactionDate,transactionDate);
    return {revenue:rep.revenueMinor,assets:rep.assetsMinor,liabilities:rep.liabilitiesMinor,equity:rep.equityMinor,
      cash:rep.closingCashMinor,profit:rep.profitMinor,
      cogs:rep.trialBalance.filter(x=>x.key==='cost_of_goods_sold').reduce((sum,x)=>sum+x.balanceMinor,0),
      receivable:rep.trialBalance.filter(x=>x.key==='accounts_receivable').reduce((sum,x)=>sum+x.balanceMinor,0),
      payable:rep.trialBalance.filter(x=>x.key==='accounts_payable').reduce((sum,x)=>sum-x.balanceMinor,0),
      stock:await read(tx=>tx.getFirstAsync('SELECT quantity_milli,inventory_value_minor FROM stock_balances WHERE business_id=?',businessId))};
  };
  const before=await summarize();
  const expected={revenue:1200000,assets:16250000,liabilities:6000000,equity:10250000,cash:9050000,profit:250000,cogs:800000,receivable:0,payable:6000000,
    stock:{quantity_milli:90000,inventory_value_minor:7200000}};
  expect(before).toEqual(expected);
  await drain();
  expect(operations.every(id=>receipts.has(id))).toBe(true);
  const file=Buffer.from('%PDF-1.7\n%%EOF\n'), attachmentId=randomUUID();
  const digest=require('node:crypto').createHash('sha256').update(file).digest('hex');
  const scopeHeaders={'x-tradebase-device-id':register.deviceId,'x-tradebase-device-generation':'1'};
  const fileCall=(route,body,token,headers={})=>new Promise((resolve,reject)=>{
    const bytes=Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));
    const req=require('node:https').request(projectUrl+route,{method:'POST',headers:{
      'Content-Type':'application/json','Content-Length':bytes.length,Authorization:'Bearer '+token,...headers,
    }},res=>{
      const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('error',reject);
      res.on('end',()=>resolve({status:res.statusCode,bytes:Buffer.concat(chunks),headers:res.headers}));
    });
    req.setTimeout(12000,()=>req.destroy(Error('Hosted file request timeout')));
    req.on('error',reject);req.end(bytes);
  });
  const attach=await fileCall('/rest/v1/attachment_metadata?on_conflict=business_id,id',{
    business_id:businessId,id:attachmentId,entity_type:'businesses',entity_id:businessId,actor_user_id:accountId,
    name:'Synthetic.pdf',mime_type:'application/pdf',size_bytes:file.length,expected_sha256:digest,
  },first.token,scopeHeaders);
  expect(attach.status).toBe(201);
  const ids={p_business_id:businessId,p_attachment_id:attachmentId};
  const reservation=await fileCall('/rest/v1/rpc/reserve_gateway_attachment',ids,first.token,scopeHeaders);
  expect(reservation.status).toBe(200);
  const [reserved]=JSON.parse(reservation.bytes);
  expect(reserved.bucket_id).toBe('tradebase-attachments-gateway');
  expect(reserved.object_path).toMatch(/^v1\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  const upload='/storage/v1/object/'+reserved.bucket_id+'/'+reserved.object_path;
  const uploadHeaders={...scopeHeaders,'Content-Type':'application/pdf','x-upsert':'false'};
  expect((await fileCall(upload,file,first.token,uploadHeaders)).status).toBe(200);
  expect((await fileCall(upload,file,first.token,uploadHeaders)).status).toBe(409);
  expect((await fileCall('/rest/v1/rpc/finalize_attachment',ids,first.token,scopeHeaders)).status).toBe(204);
  const second=await login();
  const readerId=randomUUID();
  const snap=async(requestId,snapshotId,cursor,limit)=>{
    const result=await post(projectUrl+'/recovery/v1/snapshot',{businessId,registrationId:readerId,requestId,snapshotId,cursor,limit},second.token);
    if(result.status!==200)throw Error('Hosted snapshot '+result.status);
    return result.body;
  };
  const firstPage=await snap(randomUUID(),null,'0',1);
  const scope={...account,businessId,deviceId:firstPage.deviceId,generation:Number(firstPage.deviceGeneration)};
  await db.detachAccountDatabase(); require('expo-sqlite').__installation(1); await db.openAccountDatabase(projectUrl,accountId);
  let stage;
  for(let i=0;i<10;i++){
    stage=await recoverSnapshot(scope,args=>snap(args.p_request_id,args.p_snapshot_id,args.p_from_cursor,args.p_limit),()=>{},signal);
    if(stage.state==='projection_checked')break;
  }
  expect(stage.recovery.projected).toBe(true);
  expect((await publishRecoveredWorkspace(scope,()=>{})).projected).toBe(true);
  expect(await summarize()).toEqual(expected);
  expect(await read(tx=>tx.getFirstAsync("SELECT expense_number,payee,description FROM expenses WHERE business_id=?",businessId))).toEqual({
    expense_number:expense.number,payee:'Synthetic payee',description:'Synthetic note',
  });
  expect(await read(tx=>tx.getFirstAsync("SELECT invoice_number FROM invoices WHERE business_id=?",businessId))).toEqual({invoice_number:invoice.number});
  expect(await read(tx=>tx.getFirstAsync("SELECT count(*) AS n FROM sync_outbox WHERE business_id=?",businessId))).toEqual({n:0});
  expect(await read(tx=>tx.getAllAsync("SELECT attachment_id,direction,status FROM attachment_sync_intents WHERE business_id=?",businessId))).toEqual([
    {attachment_id:attachmentId,direction:'download',status:'pending'},
  ]);
  expect(await read(tx=>tx.getFirstAsync("SELECT 1 FROM attachments WHERE business_id=?",businessId))).toBeNull();
  const download='/functions/v1/download-private-attachment', lookup={business_id:businessId,attachment_id:attachmentId};
  const opened=await fileCall(download,lookup,second.token);
  expect(opened.status).toBe(200);
  expect(opened.bytes.equals(file)).toBe(true);
  expect(opened.headers['x-content-sha256']).toBe(digest);
  expect((await fileCall(download,lookup,foreign.token)).status).toBe(403);
  const postgresUrl=process.env.TRADEBASE_HOSTED_QA_BILLING_DATABASE;
  if(postgresUrl){
    // Exercise the deployed receipt functions through the real restricted
    // role while the public Worker billing endpoint is deliberately disabled.
    const targetDatabase=new URL(postgresUrl);
    if(targetDatabase.pathname!=='/tradebase_live'||targetDatabase.username!=='tradebase_live_runtime') {
      throw Error('Use the restricted TradeBase Worker runtime login for hosted billing QA');
    }
    const {neon,neonConfig}=require('../api/worker/node_modules/@neondatabase/serverless');
    neonConfig.fetchFunction=(url,init)=>new Promise((resolve,reject)=>{
      const target=new URL(url);
      if(target.protocol!=='https:'||!target.hostname.endsWith('.neon.tech')) throw Error('Unexpected Neon QA transport');
      const request=require('node:https').request(target,{method:init.method,headers:init.headers},response=>{
        const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('error',reject);
        response.on('end',()=>resolve(new Response(Buffer.concat(chunks),{
          status:response.statusCode,headers:response.headers,
        })));
      });
      request.setTimeout(15000,()=>request.destroy(Error('Neon QA request timeout')));
      request.on('error',reject);
      request.end(init.body);
    });
    const sql=neon(postgresUrl);
    const restricted=async statement=>(await statement)[0]?.result;
    const hash=token=>require('node:crypto').createHash('sha256').update(token).digest('hex');
    const reply=body=>new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});
    const {prepareRecoveredBillingConfirmation,resumeRecoveredBilling}=require('../src/sync/billingActivation');
    const activationScope={...scope,snapshotId:firstPage.snapshotId,frontier:firstPage.frontier};
    const snapshotInfo=await read(tx=>tx.getFirstAsync('SELECT snapshot_id,snapshot_cursor FROM sync_recovery_state WHERE business_id=?',businessId));
    activationScope.snapshotId=snapshotInfo.snapshot_id;
    activationScope.frontier=snapshotInfo.snapshot_cursor;
    const cloudAccount={userId:accountId,url:projectUrl,revision:1};
    let billingToken=second.token, revision=1, receipt;
    const auth={
      assertAccount(value){expect(value).toEqual(cloudAccount);},
      assertBillingSession(value,current){this.assertAccount(value);expect(current).toBe(revision);},
      async preparePilotSession(value){this.assertAccount(value);return revision;},
      async requestBillingRecoveryPreview(_,request){
        return reply(await restricted(sql`SELECT tradebase_api.preview_recovered_billing_device(decode(${hash(billingToken)},'hex'),
          ${request.businessId}::uuid,${request.snapshotId}::uuid) AS result`));
      },
      async requestBillingReplacement(_,request){
        const replace=key=>restricted(sql`SELECT tradebase_api.replace_recovered_billing_device_v2(decode(${hash(billingToken)},'hex'),
          ${request.operationId}::uuid,${request.businessId}::uuid,${request.deviceId}::uuid,${request.snapshotId}::uuid,
          ${request.expectedGeneration}::bigint,${request.expectedFrontier}::bigint,${request.confirmedPreviousDevice}::uuid,${key}::text) AS result`);
        if(receipt){
          const wrongKey=(request.deviceKey.startsWith('a')?'b':'a')+request.deviceKey.slice(1);
          await expect(replace(wrongKey)).rejects.toMatchObject({code:'42501'});
        }
        const result=await replace(request.deviceKey);
        if(!receipt){receipt=result;throw Error('Synthetic transfer response lost');}
        return reply(result);
      },
      async requestSyncRpc(_,rpc,args){
        const result=await post(projectUrl+'/rest/v1/rpc/'+rpc,args,billingToken);
        if(result.status!==200)throw Error('Hosted device proof '+result.status);
        return reply(result.body);
      },
    };
    const confirmation=await prepareRecoveredBillingConfirmation(auth,cloudAccount,activationScope,signal);
    await expect(confirmation.confirm(signal)).rejects.toThrow('Synthetic transfer response lost');
    const fresh=await login();
    expect(fresh.token===billingToken).toBe(false);
    billingToken=fresh.token;
    revision++;
    await db.detachAccountDatabase();await db.openAccountDatabase(projectUrl,accountId);
    expect(await resumeRecoveredBilling(auth,cloudAccount,businessId,signal)).toEqual(receipt);
    const writer=await read(tx=>tx.getFirstAsync('SELECT device_id,generation,state FROM sync_device_authority WHERE business_id=?',businessId));
    expect(writer).toEqual({device_id:scope.deviceId,generation:scope.generation+1,state:'active'});
    const deny=await post(projectUrl+'/rest/v1/rpc/reserve_sync_document_numbers_v1',{
      business_id:businessId,device_id:register.deviceId,device_generation:1,
      request_id:randomUUID(),document_type:'invoice',batch_size:16,
    },first.token);
    expect(deny.status).toBe(403);
    const available=await read(tx=>tx.getFirstAsync(`SELECT i.customer_id, l.catalog_item_id FROM invoices i
      JOIN invoice_items l ON l.business_id=i.business_id AND l.invoice_id=i.id WHERE i.business_id=?`,businessId));
    const operationId=randomUUID();
    const followup=await postInvoice({businessId,operationId,transactionDate,customerId:available.customer_id,
      items:[{catalogItemId:available.catalog_item_id,quantityMilli:1000,unitPriceMinor:120000}]});
    const number=receipt.receipt.invoiceRange.prefix+'-'+String(receipt.receipt.invoiceRange.firstNumber).padStart(6,'0');
    expect(followup.number).toBe(number);
    const replacementAdapter=createProductionAdapter({financialTermsV1:true,expenseRecoveryV1:true,scope:account,assertCurrent(){},
      eligibleBusinesses:async()=>[businessId],...createProductionPersistence(),request:async(rpc,args)=>{
        const endpoint=projectUrl+'/rest/v1/rpc/'+rpc;
        const result=await post(endpoint,args,billingToken);
        if(result.status!==200)throw Error('Replacement writer '+rpc+' '+result.status);
        if(rpc==='sync_post_reserved_document_v1'){
          const duplicate=await post(endpoint,args,billingToken);
          expect(duplicate.body).toEqual(result.body);
          expect(duplicate.status).toBe(200);
        }
        return result.body;
      }});
    await new SyncWorker(createOutboxStore(account),replacementAdapter,{now:()=>Date.now()+1000,random:()=>0,leaseId:randomUUID}).run();
    expect(await read(tx=>tx.getFirstAsync('SELECT status FROM sync_outbox WHERE operation_id=?',operationId))).toEqual({status:'confirmed'});

  }
},180000);
