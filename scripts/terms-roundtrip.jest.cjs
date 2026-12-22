/* global jest, expect, afterAll, test */
'use strict';

// This opt-in integration test uses the app's actual local posting services and
// ProductionAdapter. SQLite, crypto and secure storage use Node test bindings.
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
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createProductionAdapter } = require('../src/sync/productionAdapter');
const { SyncWorker } = require('../src/sync/worker');
const { createOutboxStore } = require('../src/sync/store');
const localDb = require('../src/database/client');
const { createBusiness } = require('../src/services/businessService');
const { createOrUpdateParty, createOrUpdateCatalogItem } = require('../src/services/masterDataService');
const { postInvoice } = require('../src/services/invoiceService');
const { postPayment } = require('../src/services/paymentService');
const { createProductionPersistence } = require('../src/sync/productionPersistence');
const projectUrl = 'https://sync-harness.invalid';
let accountId = randomUUID(); const sessionId = randomUUID(); const registrationId = randomUUID();
const read = work => localDb.inReadTransaction(work);

const sqlLiteral = value => `'${String(value).replaceAll("'","''")}'`;
const jsonArg = value => `${sqlLiteral(JSON.stringify(value))}::jsonb`;
function query(sql) {
  const result = spawnSync(psql,['-X','-w','-h','127.0.0.1','-p',String(pgPort),'-U','postgres','-d',database,'-At','-v','ON_ERROR_STOP=1','-c',sql],
    { encoding:'utf8',windowsHide:true,env:{...process.env,PGPASSWORD:password,PGCONNECT_TIMEOUT:'5',PGOPTIONS:'-c statement_timeout=30000 -c lock_timeout=10000'} });
  if (result.status !== 0) throw new Error(`PostgreSQL fixture/query failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}
function rpcSql(rpc,args) {
  if (rpc === 'sync_post_command') return `public.sync_post_command(${sqlLiteral(args.business_id)}::uuid,${sqlLiteral(args.operation_id)}::uuid,${sqlLiteral(args.command)},${jsonArg(args.payload)},${jsonArg(args.envelope)})`;
  if (rpc === 'sync_command_receipt') return `public.sync_command_receipt(${sqlLiteral(args.business_id)}::uuid,${sqlLiteral(args.operation_id)}::uuid,${sqlLiteral(args.device_id)}::uuid,${Number(args.device_generation)})`;
  if (rpc === 'register_sync_device') return `public.register_sync_device(${sqlLiteral(args.p_business_id)}::uuid,${sqlLiteral(args.p_registration_id)}::uuid,${sqlLiteral(args.p_label)})`;
  if (rpc === 'sync_snapshot') return `public.sync_snapshot(${sqlLiteral(args.p_business_id)}::uuid,${sqlLiteral(args.p_device_id)}::uuid,${Number(args.p_generation)},${sqlLiteral(args.p_request_id)}::uuid,${args.p_snapshot_id ? sqlLiteral(args.p_snapshot_id) : 'null'}::uuid,${sqlLiteral(args.p_from_cursor)},${Number(args.p_limit)})`;
  if (rpc === 'approve_sync_device_transfer') return `public.approve_sync_device_transfer(${sqlLiteral(args.p_business_id)}::uuid,${sqlLiteral(args.p_target_device_id)}::uuid,${Number(args.p_expected_generation)},${Number(args.p_expected_frontier)},${args.p_lost_confirmation ? sqlLiteral(args.p_lost_confirmation) : 'null'})`;
  throw new Error(`RPC is not exposed by this harness: ${rpc}`);
}
const psql=path.join(process.env.TERMS_BIN,'psql'),pgPort=process.env.TERMS_PORT,database='tradebase_test_terms',password=process.env.PGPASSWORD;
let device,businessId;
const replacement=process.env.TERMS_REPLACEMENT==='1';
const subject=`fixture-${randomUUID()}`;
const token=()=>`decode('${require('node:crypto').randomBytes(32).toString('hex')}','hex')`;
const writer=token(), reader=token();
let activeToken=writer;
function issue(hash, initial) {
  return query(`SET ROLE tradebase_session_api; SELECT account_id FROM tradebase_api.issue_enrollment_session(
    '${subject}',${hash},clock_timestamp()+interval '10 minutes',${initial},null)`).split('\n').at(-1);
}
function runtime(expression){
  return JSON.parse(query(`SET ROLE tradebase_runtime_api; SELECT coalesce(to_jsonb(${expression}),'null'::jsonb)`).split('\n').at(-1));
}
let rpcFailure;
const receipts=new Map();
async function callRpc(rpc,args){
 const claims={sub:accountId,role:'authenticated',session_id:sessionId,is_anonymous:false};
 const send=()=>replacement ? runtime(`tradebase_api.invoke_worker_rpc(${activeToken},${sqlLiteral('rpc/'+rpc)},${jsonArg(args)})`) : JSON.parse(query(`SET request.jwt.claim.sub='${accountId}'; SET request.jwt.claim.role='authenticated'; SET request.jwt.claims=${sqlLiteral(JSON.stringify(claims))}; SET ROLE authenticated; SELECT coalesce((${rpcSql(rpc,args)})::text,'null')`).split('\n').at(-1));
 const result=send();
 if(rpc==='sync_post_command'||rpc==='sync_post_reserved_document_v1') {expect(send()).toEqual(result); receipts.set(args.operation_id,result);}
 return result;
}
afterAll(async()=>{await localDb.detachAccountDatabase();require('expo-sqlite').__cleanup();});
test('financial terms roundtrip',async()=>{
  if(replacement){
    query('INSERT INTO app_private.worker_enrollment_readiness DEFAULT VALUES');
    accountId=issue(writer,true);
  }
  await localDb.detachAccountDatabase(); await localDb.openAccountDatabase(projectUrl,accountId);
  if(replacement){
    const operationId=randomUUID(),name='Loopback production slice';
    businessId=await callRpc('create_business',{p_operation_id:operationId,p_name:name,p_currency_code:'PKR'});
    await createBusiness({id:businessId,operationId,name});
    expect(await callRpc('sync_pilot_enrollment_status_v1',{p_business_id:businessId,p_registration_id:registrationId,
      p_initialization_operation_id:operationId})).toMatchObject({registrationAllowed:true});
  } else {
  const s=await createBusiness({name:'Loopback production slice'}); businessId=s.id;
  // Synthetic native Auth/business entitlement fixture; no hosted project or credentials.
  query(`create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
    insert into auth.users(id,email) values(${sqlLiteral(accountId)}::uuid,'sync-harness@example.invalid');
    insert into auth.sessions(id,user_id) values(${sqlLiteral(sessionId)}::uuid,${sqlLiteral(accountId)}::uuid);
    insert into app_private.firebase_identities(project_id,subject,user_id) values('tradebase-5a52c','sync-harness-${accountId}',${sqlLiteral(accountId)}::uuid);
    insert into public.businesses(id,name,owner_user_id) values(${sqlLiteral(businessId)}::uuid,'Loopback production slice',${sqlLiteral(accountId)}::uuid);
    insert into public.business_members(business_id,user_id,role,active) values(${sqlLiteral(businessId)}::uuid,${sqlLiteral(accountId)}::uuid,'owner',true);`);
  }
  const registered=await callRpc('register_sync_device',{p_business_id:businessId,p_registration_id:registrationId,p_label:'TradeBase financial pilot'},new AbortController().signal);
  device={deviceId:registered.deviceId,deviceGeneration:1};
  if(!replacement) await callRpc('approve_sync_device_transfer',{p_business_id:businessId,p_target_device_id:device.deviceId,p_expected_generation:Number(registered.generation),p_expected_frontier:Number(registered.frontier)},new AbortController().signal);
  await localDb.inWriteTransaction(tx=>tx.runAsync(`INSERT INTO sync_device_authority(business_id,account_id,project_url,device_id,generation,state,verified_at)
    VALUES(?,?,?,?,?,'active',?)`,businessId,accountId,projectUrl,device.deviceId,device.deviceGeneration,new Date().toISOString()));

  const accountScope={accountId,projectUrl}; const store=createOutboxStore(accountScope);
  const adapter=createProductionAdapter({financialTermsV1:true,expenseRecoveryV1:true,scope:accountScope,assertCurrent(){},eligibleBusinesses:async()=>[businessId],...createProductionPersistence(),request:(...args)=>callRpc(...args).catch(e=>{rpcFailure??=e;throw e})});
  let now=Date.now(); const worker=()=>new SyncWorker(store,adapter,{now:()=>now,random:()=>0,leaseId:randomUUID,maxOperations:20});

  if(replacement){
    now=Date.now()+1000; await worker().run();
 if(rpcFailure) throw rpcFailure;
    expect(await read(tx=>tx.getAllAsync("select status,last_error_code from sync_outbox where status!='confirmed'"))).toEqual([]);
    const ranges=require('../src/sync/documentNumberReservations').createDocumentNumberReservations(accountScope,callRpc);
    await ranges.beginCutover(businessId);
    await ranges.replenish(businessId,new AbortController().signal);
  }
  const cash=await read(tx=>tx.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1',businessId));
  const unit=await read(tx=>tx.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1',businessId));
 const service=await createOrUpdateCatalogItem(businessId,{itemType:'service',name:'Service',unitId:unit.id,tracksInventory:false,retailPriceMinor:200});
 const base={businessId,transactionDate:'2026-12-08',operationId:randomUUID(),dueDate:'2027-01-20',items:[{catalogItemId:service,quantityMilli:1000,unitPriceMinor:200}]};
 await postInvoice({...base,customerId:null,cashAccountId:cash.id});
 const customerId=await createOrUpdateParty(businessId,'customer',{name:'Synthetic buyer'});
 const creditId=randomUUID();
 const invoice=await postInvoice({...base,operationId:creditId,customerId,dueDate:'2027-02-01'});
 const payment={businessId,transactionDate:base.transactionDate,direction:'in',partyId:customerId,financialAccountId:cash.id,amountMinor:50,method:'card',allocations:[{documentId:invoice.id,amountMinor:50}]};
 const cardId=randomUUID();
 await postPayment({...payment,operationId:cardId});
  if(replacement){
    const {createWarehouse}=require('../src/services/warehouseService');
    const {postStockChange}=require('../src/services/stockService');
    const warehouse=await read(tx=>tx.getFirstAsync('SELECT id FROM warehouses WHERE business_id=? AND is_default=1',businessId));
    const item=await createOrUpdateCatalogItem(businessId,{itemType:'product',name:'Synthetic stocked item',unitId:unit.id,tracksInventory:true,retailPriceMinor:200});
    const destination=await createWarehouse({businessId,transactionDate:base.transactionDate,operationId:randomUUID(),name:'Synthetic second warehouse'});
    const movement={businessId,transactionDate:base.transactionDate,catalogItemId:item,warehouseId:warehouse.id};
    await postStockChange({...movement,operationId:randomUUID(),mode:'adjust',quantityMilli:10000,unitCostMinor:100,note:'Synthetic found stock',reason:'found'});
    await postStockChange({...movement,operationId:randomUUID(),mode:'adjust',quantityMilli:-2000,note:'Synthetic adjustment',reason:'damaged'});
    await postStockChange({...movement,operationId:randomUUID(),mode:'transfer',quantityMilli:5000,destinationWarehouseId:destination.id,note:'Synthetic transfer'});
    await postStockChange({...movement,operationId:randomUUID(),mode:'reconcile',quantityMilli:4000,unitCostMinor:100,note:'Synthetic stock count'});
  }
 const cancelledInvoiceOp=randomUUID(), correctionOp=randomUUID();
 if(replacement){
   const cancelledInvoice=await postInvoice({...base,operationId:cancelledInvoiceOp,customerId});
   now=Date.now()+1000; await worker().run();
   if(rpcFailure) throw rpcFailure;
   await require('../src/services/correctionService').correctTransaction({businessId,operationId:correctionOp,
     transactionDate:base.transactionDate,originalType:'invoice',originalId:cancelledInvoice.id,reason:'Synthetic workspace recovery cancellation'});
 }
 const returnOp=randomUUID();
 if(replacement){
   query(`DO $setup$ BEGIN EXECUTE replace(
     pg_get_functiondef('app_private.require_sync_financial_pilot_command(uuid,uuid,bigint,uuid,text)'::regprocedure),
     'if cmd not in (', $list$if cmd not in ('sales_return',$list$); END $setup$`);
   const invoiceItem=await read(tx=>tx.getFirstAsync('SELECT id FROM invoice_items WHERE invoice_id=?',invoice.id));
   await require('../src/services/salesReturnService').postSalesReturn({businessId,operationId:returnOp,
     transactionDate:base.transactionDate,invoiceId:invoice.id,items:[{invoiceItemId:invoiceItem.id,quantityMilli:250,restock:false}]});
 }
 const expenseOp=randomUUID();
 const { postExpense } = require('../src/services/expenseService');
 const { createOrUpdateCategory } = require('../src/services/masterDataService');
 const expenseCategory = await createOrUpdateCategory(businessId,{kind:'expense',name:'Synthetic expense category'});
 const expense=await postExpense({businessId,operationId:expenseOp,transactionDate:base.transactionDate,financialAccountId:cash.id,
   amountMinor:25,categoryId:expenseCategory,title:'Synthetic stationery',payee:'Synthetic payee',description:'Synthetic expense note'});
 now=Date.now()+1000; await worker().run();
 if(rpcFailure) throw rpcFailure;
 expect(await read(tx=>tx.getAllAsync("select command_type,status,last_error_code from sync_outbox where status!='confirmed'"))).toEqual([]);
 if(replacement){
   expect(query(`SELECT has_any_column_privilege('tradebase_runtime_api','public.journal_entries','SELECT'),
     has_function_privilege('tradebase_runtime_api','app_private.financial_journal_complete()','EXECUTE')`)).toBe('f|f');
   // Synthetic dangling draft: commit under the same restricted role as the RPC.
   expect(()=>query(`BEGIN;
     INSERT INTO public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id)
     SELECT o.business_id,o.id,current_date,'invoice','${accountId}' FROM public.operations o
     WHERE o.business_id='${businessId}' AND NOT EXISTS (SELECT 1 FROM public.journal_entries j
       WHERE j.business_id=o.business_id AND j.operation_id=o.id) LIMIT 1;
     SET LOCAL ROLE tradebase_runtime_api; COMMIT`)).toThrow('Draft journal cannot commit');
 }
 const historical={};
 if(replacement){
   const addParty=async(kind,name)=>{
     const id=await createOrUpdateParty(businessId,kind,{name});
     now=Date.now()+1000; await worker().run();
     if(rpcFailure) throw rpcFailure;
     return createProductionPersistence().resolve({...accountScope,businessId},kind,id);
   };
   const debt=await addParty('customer','Synthetic opening receivable');
   const advance=await addParty('supplier','Synthetic opening supplier credit');
   const paymentParty=await addParty('customer','Synthetic corrected payment customer');
   const credited=await addParty('customer','Synthetic allocation replacement customer');
   const remoteCash=await createProductionPersistence().resolve({...accountScope,businessId},'financial_account',cash.id);
   const remoteWarehouse=query(`SELECT id FROM public.warehouses WHERE business_id='${businessId}' AND is_default`);
   const product=query(`SELECT id FROM public.catalog_items WHERE business_id='${businessId}' AND name='Synthetic stocked item'`);
   // Seed historical commands in the disposable cluster through the same
   // authenticated financial engine. The production command gate stays intact.
   const post=(command, fields)=>{
     const operation=randomUUID();
     const body=jsonArg({transaction_date:'2026-12-09',...fields,...(command==='opening'?{reason:'Synthetic opening'}:{})});
     return JSON.parse(query(`
       SELECT account_id FROM tradebase_api.resolve_worker_session(${writer});
       INSERT INTO app_private.sync_command_context VALUES(pg_current_xact_id(),pg_backend_pid(),'${businessId}','${accountId}','${operation}');
       SELECT public.post_command('${businessId}','${operation}',${sqlLiteral(command)},${body});
       DELETE FROM app_private.sync_command_context WHERE operation_id='${operation}'`).split('\n').at(-2));
   };
   historical.opening=post('opening',{party_type:'customer',party_id:debt,amount_minor:300});
   historical.settlement=post('opening_settlement',{party_type:'customer',party_id:debt,opening_id:historical.opening.id,
     financial_account_id:remoteCash,amount_minor:75});
   historical.negative=post('opening',{party_type:'supplier',party_id:advance,amount_minor:-200});
   historical.refund=post('refund',{party_type:'supplier',party_id:advance,opening_id:historical.negative.id,
     financial_account_id:remoteCash,amount_minor:35});
   const buy=()=>post('purchase',{party_id:advance,warehouse_id:remoteWarehouse,
     items:[{catalog_item_id:product,quantity_milli:2000,unit_price_minor:100}]});
   historical.bill=buy();
   const line=query(`SELECT id FROM public.financial_document_items WHERE business_id='${businessId}' AND document_id='${historical.bill.id}'`);
   historical.returned=post('purchase_return',{purchase_id:historical.bill.id,items:[{purchase_item_id:line,quantity_milli:1000}]});
   historical.cancelled=buy();
   const correct=(type,id)=>post('correct',{original_type:type,original_id:id,reason:'Synthetic historical correction'});
   historical.purchaseCorrection=correct('purchase',historical.cancelled.id);
   historical.application=post('advance_application',{party_type:'supplier',party_id:advance,
     opening_id:historical.negative.id,amount_minor:25,
     allocations:[{document_id:historical.bill.id,amount_minor:25}]});

   const remoteService=await createProductionPersistence().resolve({...accountScope,businessId},'catalog_item',service);
   historical.correctedInvoice=post('invoice',{party_id:credited,warehouse_id:remoteWarehouse,
      items:[{catalog_item_id:remoteService,quantity_milli:1000,unit_price_minor:200}]});
   historical.payment=post('receipt',{party_id:credited,financial_account_id:remoteCash,amount_minor:200,
      allocations:[{document_id:historical.correctedInvoice.id,amount_minor:200}]});
   historical.paymentCorrection=correct('payment',historical.payment.id);
   historical.replacementPayment=post('receipt',{party_id:credited,financial_account_id:remoteCash,amount_minor:200,
      allocations:[{document_id:historical.correctedInvoice.id,amount_minor:200}]});
   historical.expenseCorrection=correct('expense',receipts.get(expenseOp).result.id);
   const capital=post('owner_contribution',{financial_account_id:remoteCash,amount_minor:100});
   historical.capitalCorrection=correct('owner_contribution',capital.journal_id);
   historical.freePayment=post('receipt',{party_id:paymentParty,financial_account_id:remoteCash,amount_minor:30});
   historical.cashRefund=post('refund',{party_type:'customer',party_id:paymentParty,financial_account_id:remoteCash,amount_minor:15});
   const finalParty=await addParty('customer','Synthetic cancel after payment reversal');
   historical.reversedAndCancelled=post('invoice',{party_id:finalParty,warehouse_id:remoteWarehouse,
     items:[{catalog_item_id:remoteService,quantity_milli:1000,unit_price_minor:200}]});
   historical.reversedAllocation=post('receipt',{party_id:finalParty,financial_account_id:remoteCash,amount_minor:50,
     allocations:[{document_id:historical.reversedAndCancelled.id,amount_minor:50}]});
   correct('payment',historical.reversedAllocation.id);
   correct('invoice',historical.reversedAndCancelled.id);

 }
 const sale=receipts.get(base.operationId);
 await localDb.detachAccountDatabase();require('expo-sqlite').__installation(1);await localDb.openAccountDatabase(projectUrl,accountId);
 const scope={...accountScope,businessId,deviceId:device.deviceId,generation:1};
 const registration=randomUUID();
 const snapshot=(request,id,cursor,limit)=>runtime(`tradebase_api.read_recovery_snapshot(${reader},'${businessId}','${registration}',
   '${request}',${id?sqlLiteral(id):'null'},${sqlLiteral(cursor)},${limit})`);
 let page;
 if(replacement){
   expect(issue(reader,false)).toBe(accountId);
   const first=snapshot(randomUUID(),null,'0',1);
   scope.deviceId=first.deviceId;
   expect(scope.deviceId).not.toBe(device.deviceId);

 }
 const result=await require('../src/sync/snapshotRecovery').recoverSnapshot(scope,async args=>{
   if(!replacement)return callRpc('sync_snapshot',args);
   page=snapshot(args.p_request_id,args.p_snapshot_id,args.p_from_cursor,args.p_limit);
   return page;
 },()=>{},new AbortController().signal);
 if(!result.recovery?.projected) throw Error(JSON.stringify(result));
 if(replacement){
   const {planProjection}=require('../src/sync/recovery');
   const staged=await read(tx=>tx.getAllAsync('SELECT table_name,record_key,row_json,revision FROM sync_server_records WHERE business_id=?',businessId));
   expect(planProjection(scope,staged)).toEqual(expect.arrayContaining([
     expect.objectContaining({table:'sales_returns'}),
     expect.objectContaining({table:'transaction_corrections'}),
   ]));
   const corrupt=(table, matches, fields)=>staged.map(record=>{
     const row=JSON.parse(record.row_json);
     return record.table_name===table && matches(row)
       ? {...record,row_json:JSON.stringify({...row,...fields})} : record;
   });
   expect(()=>planProjection(scope,corrupt('financial_document_items', row=>row.original_item_id!==null,
     {original_item_id:randomUUID()}))).toThrow('return_original_line_missing');
   expect(()=>planProjection(scope,corrupt('financial_corrections', ()=>true,
     {original_journal_id:randomUUID()}))).toThrow('cancellation_original_journal_missing');
   expect(()=>planProjection(scope,corrupt('payments', row=>row.id===historical.settlement.id,
     {opening_id:historical.negative.id}))).toThrow('settlement_opening_mismatch');
   expect(()=>planProjection(scope,corrupt('payments', row=>row.id===historical.settlement.id,
     {amount_minor:301}))).toThrow('settlement_exceeds_opening');


 }
 expect(result.recovery.writable).toBe(false);
 await require('../src/sync/recoveredIdentities').recordRecoveredIdentities(scope,()=>{});
 const get=(sql,id)=>read(tx=>tx.getFirstAsync(sql,id));
 expect(await get('SELECT operation_id,due_date FROM invoices WHERE id=?',sale.result.id)).toEqual({operation_id:sale.result.invoice_operation_id,due_date:base.dueDate});
 expect(await get('SELECT operation_id,payment_method FROM payments WHERE id=?',sale.result.payment_id)).toEqual({operation_id:sale.result.receipt_operation_id,payment_method:'cash'});
 const recovered=await get('SELECT id,due_date,customer_id FROM invoices WHERE operation_id=?',creditId);
 expect(recovered).toMatchObject({id:receipts.get(creditId).result.id,due_date:'2027-02-01'});
 const card=await get('SELECT id,payment_method,financial_account_id FROM payments WHERE operation_id=?',cardId);
 expect(card).toMatchObject({id:receipts.get(cardId).result.id,payment_method:'card'});
 expect(await get('SELECT id,expense_number,title,payee,description,amount_minor,category_id FROM expenses WHERE operation_id=?',expenseOp)).toEqual({
   id:receipts.get(expenseOp).result.id,expense_number:expense.number,title:'Synthetic stationery',payee:'Synthetic payee',
   description:'Synthetic expense note',amount_minor:25,category_id:receipts.get(expenseOp).effects.find(e=>e.role==='document').values.expense_details.category_id,
 });
 if(replacement){
   expect(await read(tx=>tx.getAllAsync('SELECT quantity_milli,inventory_value_minor FROM stock_balances WHERE business_id=? ORDER BY quantity_milli',businessId)))
     .toEqual([{quantity_milli:5000,inventory_value_minor:500},{quantity_milli:5000,inventory_value_minor:500}]);
 }
 if(replacement){
   expect(await get('SELECT amount_minor FROM opening_balances WHERE id=?',historical.opening.id)).toEqual({amount_minor:300});
   expect(await get('SELECT source_type FROM journal_entries WHERE source_id=?',historical.settlement.id)).toEqual({source_type:'opening_settlement'});
   expect(await get('SELECT source_type FROM journal_entries WHERE source_id=?',historical.application.id)).toEqual({source_type:'opening_advance_application'});
   const restoredOpenings=await require('../src/services/openingSettlementService').listOpeningSettlements(businessId);
   expect(restoredOpenings.find(row=>row.id===historical.opening.id).remainingMinor).toBe(225);
   expect(restoredOpenings.find(row=>row.id===historical.negative.id).remainingMinor).toBe(140);

   expect(await get('SELECT direction,amount_minor FROM payments WHERE id=?',historical.refund.id)).toEqual({direction:'in',amount_minor:35});
   expect(await get('SELECT direction,amount_minor FROM payments WHERE id=?',historical.cashRefund.id)).toEqual({direction:'out',amount_minor:15});
   expect(await get('SELECT purchase_id,total_minor FROM purchase_returns WHERE id=?',historical.returned.id)).toEqual({purchase_id:historical.bill.id,total_minor:100});
   expect(await get('SELECT state FROM purchases WHERE id=?',historical.cancelled.id)).toEqual({state:'cancelled'});
   expect(await get('SELECT state FROM payments WHERE id=?',historical.payment.id)).toEqual({state:'reversed'});
   expect(await get('SELECT COUNT(*) AS n FROM payment_allocations WHERE invoice_id=?',historical.correctedInvoice.id)).toEqual({n:2});
   expect(await get('SELECT state FROM invoices WHERE id=?',historical.reversedAndCancelled.id)).toEqual({state:'cancelled'});
   expect(await get('SELECT invoice_id,amount_minor FROM payment_allocations WHERE payment_id=?',historical.reversedAllocation.id))
     .toEqual({invoice_id:historical.reversedAndCancelled.id,amount_minor:50});

   expect(await get('SELECT state FROM expenses WHERE id=?',receipts.get(expenseOp).result.id)).toEqual({state:'reversed'});
   expect(await get('SELECT correction_type FROM transaction_corrections WHERE id=?',historical.capitalCorrection.id)).toEqual({correction_type:'reversal'});
   const returned=receipts.get(returnOp).result;
   expect(await get('SELECT id,return_number,total_minor FROM sales_returns WHERE operation_id=?',returnOp))
     .toEqual({id:returned.id,return_number:receipts.get(returnOp).records.find(entry=>entry.table==='financial_documents' && entry.row.id===returned.id).row.document_number,total_minor:50});
   const original=receipts.get(cancelledInvoiceOp).result.id;
   expect(await get('SELECT state FROM invoices WHERE id=?',original)).toEqual({state:'cancelled'});
   expect(await get('SELECT original_id,correction_type FROM transaction_corrections WHERE operation_id=?',correctionOp))
     .toEqual({original_id:original,correction_type:'cancellation'});
 }
 const resolve=(type,id)=>createProductionPersistence().resolve(scope,type,id);
 const references=[['invoice',recovered.id],['customer',recovered.customer_id],['financial_account',card.financial_account_id]];
 for(const [type,id] of references) expect(await resolve(type,id)).toBe(id);
 await expect(postPayment({...payment,operationId:randomUUID(),partyId:recovered.customer_id,financialAccountId:card.financial_account_id,allocations:[{documentId:recovered.id,amountMinor:50}]})).rejects.toMatchObject({code:'WORKSPACE_RECOVERY_REQUIRED'});
 if(replacement){
   const proof={...scope,snapshotId:page.snapshotId,frontier:page.frontier};
   await read(tx=>require('../src/sync/recoveryReadiness').assertRecoveredProjectionReady(tx,proof));
   activeToken=reader;
   const account={userId:accountId,url:projectUrl,revision:1};
   const reply=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
   let lost;
   let billingSessionRevision=1;
   const auth={
     assertAccount(value){expect(value).toEqual(account);},
     async preparePilotSession(value){this.assertAccount(value);return billingSessionRevision;},
     assertBillingSession(value,revision){this.assertAccount(value);expect(revision).toBe(billingSessionRevision);},
     async requestBillingRecoveryPreview(value,r,signal,revision){
       this.assertBillingSession(value,revision);
       return reply(runtime(`tradebase_api.preview_recovered_billing_device(
         ${reader},${sqlLiteral(r.businessId)},${sqlLiteral(r.snapshotId)})`));
     },
     async requestBillingReplacement(value,r,signal,revision){
       this.assertBillingSession(value,revision);
       expect(r.confirmedPreviousDevice).toBe(device.deviceId);
       const replay=(key)=>runtime(`tradebase_api.replace_recovered_billing_device_v2(${activeToken},${sqlLiteral(r.operationId)},
         ${sqlLiteral(r.businessId)},${sqlLiteral(r.deviceId)},${sqlLiteral(r.snapshotId)},${sqlLiteral(r.expectedGeneration)},
         ${sqlLiteral(r.expectedFrontier)},${sqlLiteral(r.confirmedPreviousDevice)},${sqlLiteral(key)})`);
       if(lost){
         const mismatched=(r.deviceKey[0]==='a'?'b':'a')+r.deviceKey.slice(1);
         expect(()=>replay(mismatched)).toThrow('Recovery proof unavailable');
       }
       const result=replay(r.deviceKey);
       if(!lost){lost=result;throw Error('replacement response lost');}
       return reply(result);
     },
     async requestSyncRpc(value,rpc,args){
       this.assertAccount(value);
       expect(['sync_pilot_begin_rebind_v1','sync_pilot_finish_rebind_v1']).toContain(rpc);
       return reply(await callRpc(rpc,args));
     },
   };
   const {prepareRecoveredBillingConfirmation,resumeRecoveredBilling}=require('../src/sync/billingActivation');
   const signal=new AbortController().signal;
   const confirmation=await prepareRecoveredBillingConfirmation(auth,account,proof,signal);
   expect(await read(tx=>tx.getFirstAsync('SELECT operation_id FROM sync_billing_activation'))).toBeNull();
   await expect(confirmation.confirm(signal)).rejects.toThrow('replacement response lost');
   query(`UPDATE auth.worker_session_tokens SET expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=${reader}`);
   activeToken=token();
   expect(issue(activeToken,false)).toBe(accountId);
   billingSessionRevision++;
   await localDb.detachAccountDatabase();
   await localDb.openAccountDatabase(projectUrl,accountId);
   const envelope=await resumeRecoveredBilling(auth,account,businessId,signal);
   expect(envelope).toEqual(lost);
   const counters=()=>read(tx=>tx.getAllAsync(`SELECT document_type,prefix,next_number FROM document_sequences
     WHERE business_id=? AND document_type IN ('payment','journal','invoice','purchase') ORDER BY document_type`,businessId));
   expect(await counters()).toEqual([
     {document_type:'journal',prefix:'JE-G2',next_number:1},
     {document_type:'payment',prefix:'PAY-G2',next_number:1},
   ]);
   const nextPayment=randomUUID(),nextInvoice=randomUUID(),nextExpense=randomUUID();
   const item=await get('SELECT id FROM catalog_items WHERE business_id=? AND name=\'Service\'',businessId);
   await postPayment({...payment,operationId:nextPayment,partyId:recovered.customer_id,financialAccountId:card.financial_account_id,
     allocations:[{documentId:recovered.id,amountMinor:50}]});
   await postInvoice({...base,operationId:nextInvoice,customerId:recovered.customer_id,
     items:[{...base.items[0],catalogItemId:item.id}]});
   const expenseAfterRecovery=await postExpense({businessId,operationId:nextExpense,transactionDate:base.transactionDate,
     financialAccountId:card.financial_account_id,amountMinor:10,title:'After recovery'});
   expect(expenseAfterRecovery.number).toBe('EXP-G2-000001');
   now=Date.now()+1000;
   await new SyncWorker(createOutboxStore(accountScope),adapter,{now:()=>now,random:()=>0,leaseId:randomUUID,maxOperations:20}).run();
   if(rpcFailure) throw rpcFailure;
   for(const id of [nextPayment,nextInvoice,nextExpense]){
     expect(await get('SELECT status FROM sync_outbox WHERE operation_id=?',id)).toEqual({status:'confirmed'});
   }
   expect(query(`SELECT document_id FROM public.payment_allocations WHERE payment_id='${receipts.get(nextPayment).result.id}'`)).toBe(recovered.id);
   expect(receipts.get(nextInvoice).numberClaim.reservationId).toBe(envelope.receipt.invoiceRange.reservationId);
   const afterPosting=await counters();
   expect(afterPosting.find(x=>x.document_type==='payment')).toEqual({document_type:'payment',prefix:'PAY-G2',next_number:2});
   expect(afterPosting.find(x=>x.document_type==='journal').next_number).toBeGreaterThan(1);
   expect(await resumeRecoveredBilling(auth,account,businessId,signal)).toEqual(envelope);
   expect(await counters()).toEqual(afterPosting);
   return;
 }
 // Never unlock a reader. Carry the recovered server IDs back to the authorized
 // original writer, whose local IDs differ, using only confirmed mappings.
 await localDb.detachAccountDatabase();require('expo-sqlite').__installation(0);await localDb.openAccountDatabase(projectUrl,accountId);
 const local=[];
 for(const [type,id] of references){
   const mapping=await read(tx=>tx.getFirstAsync(`SELECT local_entity_id FROM sync_entity_mappings WHERE business_id=? AND account_id=? AND project_url=? AND entity_type=? AND cloud_entity_id=?`,businessId,accountId,projectUrl,type,id));
   local.push(mapping.local_entity_id);
 }
 const followup=randomUUID();
 await postPayment({...payment,operationId:followup,partyId:local[1],financialAccountId:local[2],allocations:[{documentId:local[0],amountMinor:50}]});
 now=Date.now()+1000;
 await new SyncWorker(createOutboxStore(accountScope),adapter,{now:()=>now,random:()=>0,leaseId:randomUUID,maxOperations:20}).run();
   if(rpcFailure) throw rpcFailure;
 expect(await get('SELECT status FROM sync_outbox WHERE operation_id=?',followup)).toEqual({status:'confirmed'});
 expect(query(`SELECT document_id FROM public.payment_allocations WHERE payment_id='${receipts.get(followup).result.id}'`)).toBe(recovered.id);
},60000);
