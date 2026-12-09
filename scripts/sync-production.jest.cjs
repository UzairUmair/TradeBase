'use strict';

// This opt-in integration test uses the app's actual local posting services and
// ProductionAdapter. Only Expo's SQLite/crypto host bindings are adapted to Node.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs'); const path = jest.requireActual('node:path'); const os = jest.requireActual('node:os');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tradebase-production-sync-')); const handles = [];
  return { openDatabaseAsync: async name => {
    const native = new DatabaseSync(path.join(directory, name)); handles.push(native);
    return { execAsync: async sql => native.exec(sql), runAsync: async (sql,...params) => native.prepare(sql).run(...params),
      getFirstAsync: async (sql,...params) => native.prepare(sql).get(...params) ?? null, getAllAsync: async (sql,...params) => native.prepare(sql).all(...params),
      closeAsync: async () => { if (native.isOpen) native.close(); }, withTransactionAsync: async work => { native.exec('BEGIN'); try { await work(); native.exec('COMMIT'); } catch (e) { native.exec('ROLLBACK'); throw e; } } };
  }, __cleanup: () => { handles.forEach(db => { if (db.isOpen) db.close(); }); fs.rmSync(directory,{recursive:true,force:true}); } };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID(), CryptoDigestAlgorithm: { SHA256:'sha256' },
  digestStringAsync: async (_,text) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex') }));

const http = require('node:http');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const fs = require('node:fs'); const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { createProductionAdapter } = require('../src/sync/productionAdapter');
const { SyncWorker } = require('../src/sync/worker');
const { createOutboxStore } = require('../src/sync/store');
const localDb = require('../src/database/client');
const { createBusiness } = require('../src/services/businessService');
const { createOrUpdateParty, createOrUpdateCatalogItem } = require('../src/services/masterDataService');
const { postPurchase } = require('../src/services/purchaseService');
const { postInvoice } = require('../src/services/invoiceService');
const { postPayment } = require('../src/services/paymentService');
const { postExpense } = require('../src/services/expenseService');
const { postSalesReturn } = require('../src/services/salesReturnService');
const { postRefund } = require('../src/services/refundService');
const { postPurchaseReturn } = require('../src/services/purchaseReturnService');
const { recordOwnerContribution } = require('../src/services/capitalService');
const { createFinancialAccount, postAccountTransfer, postOwnerAdjustment } = require('../src/services/accountService');
const { getFinancialReport } = require('../src/services/reportService');
const { createProductionPersistence } = require('../src/sync/productionPersistence');

const pgPort = Number(process.env.TRADEBASE_SYNC_PG_PORT); const pgBin = process.env.TRADEBASE_SYNC_PG_BIN;
const database = process.env.TRADEBASE_SYNC_PG_DB; const evidencePath = process.env.TRADEBASE_SYNC_EVIDENCE;
const psql = path.join(pgBin,'psql.exe'); const password = process.env.PGPASSWORD;
const projectUrl = 'https://sync-harness.invalid';
const accountId = randomUUID(); const sessionId = randomUUID(); const registrationId = randomUUID();
let device; let businessId; let server; let serverPort; let loseNextPost = false; let tamperOperationId = null;
const wire = []; let sqlCalls = 0;
const read = work => localDb.inReadTransaction(work);

const sqlLiteral = value => `'${String(value).replaceAll("'","''")}'`;
const jsonArg = value => `${sqlLiteral(JSON.stringify(value))}::jsonb`;
function query(sql) {
  const result = spawnSync(psql,['-X','-w','-h','127.0.0.1','-p',String(pgPort),'-U','postgres','-d',database,'-At','-v','ON_ERROR_STOP=1','-c',sql],
    { encoding:'utf8',windowsHide:true,env:{...process.env,PGPASSWORD:password,PGCONNECT_TIMEOUT:'5',PGOPTIONS:'-c statement_timeout=30000 -c lock_timeout=10000'} });
  if (result.status !== 0) throw new Error(`PostgreSQL fixture/query failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}
function runAuthenticatedRpc(call) {
  const claims = { sub:accountId, role:'authenticated', session_id:sessionId, is_anonymous:false };
  const script = path.join(os.tmpdir(),`tradebase-sync-rpc-${randomUUID()}.sql`);
  fs.writeFileSync(script,`\\set ON_ERROR_STOP on\nBEGIN;\nSELECT set_config('request.jwt.claim.sub',${sqlLiteral(accountId)},true) AS x \\gset\nSELECT set_config('request.jwt.claim.role','authenticated',true) AS x \\gset\nSELECT set_config('request.jwt.claims',${sqlLiteral(JSON.stringify(claims))},true) AS x \\gset\nSET LOCAL ROLE authenticated;\nSELECT coalesce((${call})::text,'null');\nCOMMIT;\n`);
  try {
    const output=spawnSync(psql,['-X','-w','-h','127.0.0.1','-p',String(pgPort),'-U','postgres','-d',database,'-At','-v','ON_ERROR_STOP=1','-f',script],
      {encoding:'utf8',windowsHide:true,env:{...process.env,PGPASSWORD:password,PGCONNECT_TIMEOUT:'5',PGOPTIONS:'-c statement_timeout=30000 -c lock_timeout=10000'}});
    return output;
  } finally { fs.rmSync(script,{force:true}); }
}

function rpcSql(rpc,args) {
  if (rpc === 'sync_post_command') return `public.sync_post_command(${sqlLiteral(args.business_id)}::uuid,${sqlLiteral(args.operation_id)}::uuid,${sqlLiteral(args.command)},${jsonArg(args.payload)},${jsonArg(args.envelope)})`;
  if (rpc === 'sync_command_receipt') return `public.sync_command_receipt(${sqlLiteral(args.business_id)}::uuid,${sqlLiteral(args.operation_id)}::uuid,${sqlLiteral(args.device_id)}::uuid,${Number(args.device_generation)})`;
  if (rpc === 'register_sync_device') return `public.register_sync_device(${sqlLiteral(args.p_business_id)}::uuid,${sqlLiteral(args.p_registration_id)}::uuid,${sqlLiteral(args.p_label)})`;
  if (rpc === 'approve_sync_device_transfer') return `public.approve_sync_device_transfer(${sqlLiteral(args.p_business_id)}::uuid,${sqlLiteral(args.p_target_device_id)}::uuid,${Number(args.p_expected_generation)},${Number(args.p_expected_frontier)},null)`;
  throw new Error(`RPC is not exposed by this harness: ${rpc}`);
}
function callRpc(rpc,args,signal) {
  if (signal?.aborted) return Promise.reject(Object.assign(new Error('aborted'),{code:'network'}));
  const body=Buffer.from(JSON.stringify({rpc,args})); const started=performance.now();
  return new Promise((resolve,reject) => {
    const req=http.request({hostname:'127.0.0.1',port:serverPort,path:'/rpc',method:'POST',headers:{'content-type':'application/json','content-length':body.length}},res=>{
      const chunks=[]; res.on('data',chunk=>chunks.push(chunk)); res.on('end',()=>{
        const requestHeaders=req.getHeaders();
        const requestHeaderBytes=Buffer.byteLength(`${req.method} ${req.path} HTTP/${req.protocol?.replace('http:','1.1')??'1.1'}\r\n`)+Object.entries(requestHeaders).reduce((n,[key,value])=>n+Buffer.byteLength(`${key}: ${Array.isArray(value)?value.join(', '):value}\r\n`),2);
        const response=Buffer.concat(chunks); wire.push({rpc,operationId:args.operation_id??null,requestBytes:body.length,responseBytes:response.length,
          responseHeaderBytes:Buffer.byteLength(`HTTP/${res.httpVersion} ${res.statusCode} ${res.statusMessage}\r\n`)+res.rawHeaders.reduce((n,v)=>n+Buffer.byteLength(v)+2,2),status:res.statusCode,
          requestHeaderBytes,error:res.statusCode===200?undefined:response.toString('utf8'),elapsedMs:performance.now()-started});
        if(res.statusCode!==200) return reject(Object.assign(new Error(response.toString()),{code:res.statusCode===403? 'authorization':'server'}));
        try {
          const value=JSON.parse(response.toString('utf8'));
          const metric=wire.at(-1);
          if(value&&typeof value==='object') Object.assign(metric,{receiptVersion:value.receiptVersion,effects:Array.isArray(value.effects)?value.effects.length:undefined,identities:Array.isArray(value.identities)?value.identities.length:undefined,records:Array.isArray(value.records)?value.records.length:undefined});
          resolve(value);
        } catch(error) { reject(error); }
      });
    });
    req.on('error',error=>{ wire.push({rpc,operationId:args.operation_id??null,requestBytes:body.length,responseBytes:0,responseHeaderBytes:0,status:'connection_lost',elapsedMs:performance.now()-started}); reject(Object.assign(error,{code:'network'})); });
    const abort=()=>req.destroy(new Error('aborted')); signal?.addEventListener('abort',abort,{once:true});
    req.on('close',()=>signal?.removeEventListener('abort',abort)); req.end(body);
  });
}

beforeAll(async()=>{
  server=http.createServer((req,res)=>{
    const chunks=[]; req.on('data',c=>chunks.push(c)); req.on('end',()=>{
      let incoming; try { incoming=JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { res.writeHead(400).end(); return; }
      try {
        if(req.method!=='POST'||req.url!=='/rpc') { res.writeHead(404).end(); return; }
        sqlCalls++;
        const output=runAuthenticatedRpc(rpcSql(incoming.rpc,incoming.args));
        if(output.status!==0) { res.writeHead(400,{'content-type':'application/json'}).end(JSON.stringify({error:output.stderr||output.stdout})); return; }
        const lines=output.stdout.trim().split(/\r?\n/); let result;
        for(const line of lines.reverse()){try{result=JSON.parse(line);break;}catch{}}
        if(result===undefined) throw new Error(`RPC did not return JSON: ${output.stdout}`);
        if(incoming.rpc==='sync_post_command'&&loseNextPost) { loseNextPost=false; req.socket.destroy(); return; }
        if(incoming.args.operation_id===tamperOperationId&&result!==null) {
          const receipt=result.receipt??result; const entity=receipt.effects?.find(effect=>effect.role==='entity');
          if(!entity) throw new Error(`Receipt entity effect missing: ${JSON.stringify(result)}`);
          const field=Object.keys(entity.values).find(key=>typeof entity.values[key]==='string');
          if(!field) throw new Error(`Receipt entity has no string field: ${JSON.stringify(entity)}`);
          entity.values[field]+=' (tampered response)'; tamperOperationId=null;
        }
        const bytes=Buffer.from(JSON.stringify(result)); res.writeHead(200,{'content-type':'application/json','content-length':bytes.length,'cache-control':'no-store'}); res.end(bytes);
      } catch(error) { res.writeHead(500,{'content-type':'application/json'}).end(JSON.stringify({error:String(error)})); }
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)); serverPort=server.address().port;
});

afterAll(async()=>{ await localDb.detachAccountDatabase().catch(()=>{}); require('expo-sqlite').__cleanup(); if(server) await new Promise(resolve=>server.close(resolve)); });

test('golden financial postings traverse ProductionAdapter and SyncWorker to native PostgreSQL receipts',async()=>{
  await localDb.detachAccountDatabase(); await localDb.openAccountDatabase(projectUrl,accountId);
  const s=await createBusiness({name:'Loopback production slice'}); businessId=s.id;
  // Synthetic native Auth/business entitlement fixture; no hosted project or credentials.
  query(`create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
    insert into auth.users(id,email) values(${sqlLiteral(accountId)}::uuid,'sync-harness@example.invalid');
    insert into auth.sessions(id,user_id) values(${sqlLiteral(sessionId)}::uuid,${sqlLiteral(accountId)}::uuid);
    insert into app_private.firebase_identities(project_id,subject,user_id) values('tradebase-5a52c','sync-harness-${accountId}',${sqlLiteral(accountId)}::uuid);
    insert into public.businesses(id,name,owner_user_id) values(${sqlLiteral(businessId)}::uuid,'Loopback production slice',${sqlLiteral(accountId)}::uuid);
    insert into public.business_members(business_id,user_id,role,active) values(${sqlLiteral(businessId)}::uuid,${sqlLiteral(accountId)}::uuid,'owner',true);`);
  const registered=await callRpc('register_sync_device',{p_business_id:businessId,p_registration_id:registrationId,p_label:'local integration fixture'},new AbortController().signal);
  device={deviceId:registered.deviceId,deviceGeneration:1};
  await callRpc('approve_sync_device_transfer',{p_business_id:businessId,p_target_device_id:device.deviceId,p_expected_generation:Number(registered.generation),p_expected_frontier:Number(registered.frontier)},new AbortController().signal);
  await localDb.inWriteTransaction(tx=>tx.runAsync(`INSERT INTO sync_device_authority(business_id,account_id,project_url,device_id,generation,state,verified_at)
    VALUES(?,?,?,?,?,'active',?)`,businessId,accountId,projectUrl,device.deviceId,device.deviceGeneration,new Date().toISOString()));

  const accountScope={accountId,projectUrl}; const store=createOutboxStore(accountScope);
  const adapter=createProductionAdapter({scope:accountScope,assertCurrent(){},eligibleBusinesses:async()=>[businessId],...createProductionPersistence(),request:callRpc});
  let now=Date.now(); const worker=()=>new SyncWorker(store,adapter,{now:()=>now,random:()=>0,leaseId:randomUUID,maxOperations:20});

  // Lose the HTTP response after PostgreSQL commits business initialization.
  // Retry must keep the same operation ID and recover the durable receipt.
  const head=await read(tx=>tx.getFirstAsync("SELECT operation_id FROM sync_outbox WHERE business_id=? AND command_type='business.create'",businessId));
  expect(head).toBeTruthy();
  loseNextPost=true; await worker().run();
  const failed=await read(tx=>tx.getFirstAsync('SELECT status,attempt_count,operation_id,last_error_code FROM sync_outbox WHERE operation_id=?',head.operation_id));
  if(failed.status!=='retry_scheduled') throw new Error(`Lost-response injection was not reached as a network failure: ${JSON.stringify({failed,wire})}`);
  expect(failed).toMatchObject({status:'retry_scheduled',attempt_count:1,operation_id:head.operation_id});
  now+=501; await worker().run();
  expect((await read(tx=>tx.getFirstAsync('SELECT status,attempt_count FROM sync_outbox WHERE operation_id=?',head.operation_id))).status).toBe('confirmed');

  const cash=await read(tx=>tx.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1',businessId));
  const unit=await read(tx=>tx.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1',businessId));
  await recordOwnerContribution({businessId,operationId:randomUUID(),financialAccountId:cash.id,amountMinor:10000000,transactionDate:'2026-12-08'});
  const customer=await createOrUpdateParty(businessId,'customer',{name:'Loopback customer'});
  const product=await createOrUpdateCatalogItem(businessId,{itemType:'product',name:'Loopback inventory',unitId:unit.id,tracksInventory:true,purchasePriceMinor:80000,retailPriceMinor:120000});
  const base={businessId,transactionDate:'2026-12-08'};
  const supplier=await createOrUpdateParty(businessId,'supplier',{name:'Loopback supplier'});
  const purchase=await postPurchase({...base,operationId:randomUUID(),supplierId:supplier,items:[
    {catalogItemId:product,quantityMilli:50000,unitCostMinor:80000},{catalogItemId:product,quantityMilli:50000,unitCostMinor:80000}]});
  const supplierPayment=await postPayment({...base,operationId:randomUUID(),direction:'out',partyId:supplier,financialAccountId:cash.id,amountMinor:2000000,allocations:[{documentId:purchase.id,amountMinor:2000000}]});
  const invoice=await postInvoice({...base,operationId:randomUUID(),customerId:customer,items:[
    {catalogItemId:product,quantityMilli:5000,unitPriceMinor:120000},{catalogItemId:product,quantityMilli:5000,unitPriceMinor:120000}]});
  const payment=await postPayment({...base,operationId:randomUUID(),direction:'in',partyId:customer,financialAccountId:cash.id,amountMinor:1200000,allocations:[{documentId:invoice.id,amountMinor:1200000}]});
  const expense=await postExpense({...base,operationId:randomUUID(),title:'Other expense',expenseAccountKey:'other_expense',financialAccountId:cash.id,amountMinor:150000});
  const invoiceLine=await read(tx=>tx.getFirstAsync('SELECT id FROM invoice_items WHERE invoice_id=? ORDER BY id LIMIT 1',invoice.id));
  const salesReturn=await postSalesReturn({...base,operationId:randomUUID(),invoiceId:invoice.id,items:[{invoiceItemId:invoiceLine.id,quantityMilli:2000,restock:true}]});
  expect(purchase.id).toBeTruthy(); expect(payment.id).toBeTruthy(); expect(supplierPayment.id).toBeTruthy(); expect(expense.id).toBeTruthy(); expect(salesReturn.id).toBeTruthy();
  now=Date.now(); await worker().run();
  const initialDelivery=await read(async tx=>({rows:await tx.getAllAsync("SELECT command_type,status,last_error_code,operation_id FROM sync_outbox WHERE business_id=? ORDER BY local_sequence",businessId),issues:await tx.getAllAsync('SELECT code,details_json FROM sync_reconciliation_issues WHERE business_id=?',businessId)}));
  if(initialDelivery.rows.some(row=>!['confirmed','covered_by_parent'].includes(row.status))) {
    const failed=await read(tx=>tx.getFirstAsync("SELECT * FROM sync_outbox WHERE command_type='sales_return.post' AND business_id=?",businessId));
    const prepared=await read(tx=>tx.getFirstAsync('SELECT prepared_json FROM sync_prepared_commands WHERE operation_id=?',failed.operation_id));
    throw new Error(`Initial financial commands did not reconcile: ${JSON.stringify({initialDelivery,failed,prepared:prepared&&JSON.parse(prepared.prepared_json),recentWire:wire.slice(-24)})}`);
  }
  const golden=await getFinancialReport(businessId,'2026-12-01','2026-12-31');
  expect(golden).toMatchObject({revenueMinor:960000,profitMinor:170000,assetsMinor:16410000,liabilitiesMinor:6240000,equityMinor:10170000,inventoryValueMinor:7360000,closingCashMinor:9050000});
  expect(golden.stocks[0].quantityMilli).toBe(92000);
  const cashSale=await postInvoice({...base,operationId:randomUUID(),customerId:null,cashAccountId:cash.id,items:[{catalogItemId:product,quantityMilli:1000,unitPriceMinor:120000}]});
  now=Date.now(); await worker().run();
  const withCashSale=await getFinancialReport(businessId,'2026-12-01','2026-12-31');
  expect(withCashSale).toMatchObject({revenueMinor:1080000,profitMinor:210000,assetsMinor:16450000,liabilitiesMinor:6240000,equityMinor:10210000,inventoryValueMinor:7280000,closingCashMinor:9170000});
  const serverReport=JSON.parse(query(`with balances as (select l.account_key,sum(l.debit_minor-l.credit_minor) as balance from public.journal_lines l join public.journal_entries j on j.business_id=l.business_id and j.id=l.journal_entry_id where l.business_id=${sqlLiteral(businessId)}::uuid and j.state='posted' group by l.account_key), stock as (select coalesce(sum(inventory_value_minor),0) as value from public.stock_balances where business_id=${sqlLiteral(businessId)}::uuid) select json_build_object(
    'closingCashMinor',(select balance from balances where account_key='cash'),
    'inventoryValueMinor',(select value from stock),
    'revenueMinor',-coalesce((select balance from balances where account_key='sales_revenue'),0)-coalesce((select balance from balances where account_key='sales_returns'),0),
    'expenseMinor',coalesce((select sum(balance) from balances where account_key in ('cost_of_goods_sold','expense')),0),
    'profitMinor',-coalesce((select balance from balances where account_key='sales_revenue'),0)-coalesce((select balance from balances where account_key='sales_returns'),0)-coalesce((select sum(balance) from balances where account_key in ('cost_of_goods_sold','expense')),0),
    'assetsMinor',coalesce((select balance from balances where account_key='cash'),0)+coalesce((select balance from balances where account_key='inventory'),0)+coalesce((select balance from balances where account_key='accounts_receivable'),0),
     'liabilitiesMinor',-coalesce((select sum(balance) from balances where account_key in ('accounts_payable','customer_advances','supplier_advances')),0),
    'equityMinor',-coalesce((select balance from balances where account_key='owner_equity'),0)+(-coalesce((select balance from balances where account_key='sales_revenue'),0)-coalesce((select balance from balances where account_key='sales_returns'),0)-coalesce((select sum(balance) from balances where account_key in ('cost_of_goods_sold','expense')),0)))::text`));
  expect(serverReport).toMatchObject({closingCashMinor:withCashSale.closingCashMinor,inventoryValueMinor:withCashSale.inventoryValueMinor,revenueMinor:withCashSale.revenueMinor,profitMinor:withCashSale.profitMinor,assetsMinor:withCashSale.assetsMinor,liabilitiesMinor:withCashSale.liabilitiesMinor,equityMinor:withCashSale.equityMinor});
  const refundOperationId=randomUUID();
  const refund=await postRefund({...base,operationId:refundOperationId,partyType:'customer',partyId:customer,financialAccountId:cash.id,amountMinor:100000});
  now=Date.now(); await worker().run();
  const refundDelivery=await read(tx=>tx.getFirstAsync('SELECT status,last_error_code FROM sync_outbox WHERE operation_id=?',refundOperationId));
  if(refundDelivery.status!=='confirmed') {
    throw new Error(`Refund did not reconcile: ${JSON.stringify({refundDelivery,issue:await read(tx=>tx.getFirstAsync('SELECT code,details_json FROM sync_reconciliation_issues WHERE operation_id=?',refundOperationId)),wire:wire.slice(-12)})}`);
  }
  const afterRefund=await getFinancialReport(businessId,'2026-12-01','2026-12-31');
  const serverAfterRefund=JSON.parse(query(`with balances as (select l.account_key,sum(l.debit_minor-l.credit_minor) as balance from public.journal_lines l join public.journal_entries j on j.business_id=l.business_id and j.id=l.journal_entry_id where l.business_id=${sqlLiteral(businessId)}::uuid and j.state='posted' group by l.account_key), stock as (select coalesce(sum(inventory_value_minor),0) as value from public.stock_balances where business_id=${sqlLiteral(businessId)}::uuid) select json_build_object(
    'closingCashMinor',(select balance from balances where account_key='cash'),'inventoryValueMinor',(select value from stock),
    'revenueMinor',-coalesce((select balance from balances where account_key='sales_revenue'),0)-coalesce((select balance from balances where account_key='sales_returns'),0),
    'expenseMinor',coalesce((select sum(balance) from balances where account_key in ('cost_of_goods_sold','expense')),0),
    'profitMinor',-coalesce((select balance from balances where account_key='sales_revenue'),0)-coalesce((select balance from balances where account_key='sales_returns'),0)-coalesce((select sum(balance) from balances where account_key in ('cost_of_goods_sold','expense')),0),
    'assetsMinor',coalesce((select balance from balances where account_key='cash'),0)+coalesce((select value from stock),0)+coalesce((select balance from balances where account_key='accounts_receivable'),0),
    'liabilitiesMinor',-coalesce((select sum(balance) from balances where account_key in ('accounts_payable','customer_advances','supplier_advances')),0),
    'equityMinor',-coalesce((select balance from balances where account_key='owner_equity'),0)+(-coalesce((select balance from balances where account_key='sales_revenue'),0)-coalesce((select balance from balances where account_key='sales_returns'),0)-coalesce((select sum(balance) from balances where account_key in ('cost_of_goods_sold','expense')),0)))::text`));
  expect(serverAfterRefund).toMatchObject({closingCashMinor:afterRefund.closingCashMinor,inventoryValueMinor:afterRefund.inventoryValueMinor,revenueMinor:afterRefund.revenueMinor,
    expenseMinor:afterRefund.expenseMinor,profitMinor:afterRefund.profitMinor,assetsMinor:afterRefund.assetsMinor,liabilitiesMinor:afterRefund.liabilitiesMinor,equityMinor:afterRefund.equityMinor});
  const purchaseLines=await read(tx=>tx.getAllAsync('SELECT id FROM purchase_items WHERE purchase_id=? ORDER BY id',purchase.id));
  const purchaseReturnOperationId=randomUUID();
  const purchaseReturn=await postPurchaseReturn({...base,operationId:purchaseReturnOperationId,purchaseId:purchase.id,items:purchaseLines.map(line=>({purchaseItemId:line.id,quantityMilli:1000}))});
  now=Date.now(); await worker().run();
  const purchaseReturnDelivery=await read(tx=>tx.getFirstAsync('SELECT status,last_error_code FROM sync_outbox WHERE operation_id=?',purchaseReturnOperationId));
  if(purchaseReturnDelivery.status!=='confirmed') throw new Error(`Purchase return did not reconcile: ${JSON.stringify({purchaseReturnDelivery,issue:await read(tx=>tx.getFirstAsync('SELECT code,details_json FROM sync_reconciliation_issues WHERE operation_id=?',purchaseReturnOperationId)),wire:wire.slice(-12)})}`);
  const afterPurchaseReturn=await getFinancialReport(businessId,'2026-12-01','2026-12-31');
  const serverAfterPurchaseReturn=JSON.parse(query(`with balances as (select l.account_key,sum(l.debit_minor-l.credit_minor) as balance from public.journal_lines l join public.journal_entries j on j.business_id=l.business_id and j.id=l.journal_entry_id where l.business_id=${sqlLiteral(businessId)}::uuid and j.state='posted' group by l.account_key), stock as (select coalesce(sum(inventory_value_minor),0) as value from public.stock_balances where business_id=${sqlLiteral(businessId)}::uuid) select json_build_object(
    'closingCashMinor',(select balance from balances where account_key='cash'),'inventoryValueMinor',(select value from stock),
    'revenueMinor',-coalesce((select balance from balances where account_key='sales_revenue'),0)-coalesce((select balance from balances where account_key='sales_returns'),0),
    'expenseMinor',coalesce((select sum(balance) from balances where account_key in ('cost_of_goods_sold','expense')),0),
    'profitMinor',-coalesce((select balance from balances where account_key='sales_revenue'),0)-coalesce((select balance from balances where account_key='sales_returns'),0)-coalesce((select sum(balance) from balances where account_key in ('cost_of_goods_sold','expense')),0),
    'assetsMinor',coalesce((select balance from balances where account_key='cash'),0)+coalesce((select value from stock),0)+coalesce((select balance from balances where account_key='accounts_receivable'),0),
    'liabilitiesMinor',-coalesce((select sum(balance) from balances where account_key in ('accounts_payable','customer_advances','supplier_advances')),0),
    'equityMinor',-coalesce((select balance from balances where account_key='owner_equity'),0)+(-coalesce((select balance from balances where account_key='sales_revenue'),0)-coalesce((select balance from balances where account_key='sales_returns'),0)-coalesce((select sum(balance) from balances where account_key in ('cost_of_goods_sold','expense')),0)))::text`));
  expect(serverAfterPurchaseReturn).toMatchObject({closingCashMinor:afterPurchaseReturn.closingCashMinor,inventoryValueMinor:afterPurchaseReturn.inventoryValueMinor,revenueMinor:afterPurchaseReturn.revenueMinor,
    expenseMinor:afterPurchaseReturn.expenseMinor,profitMinor:afterPurchaseReturn.profitMinor,assetsMinor:afterPurchaseReturn.assetsMinor,liabilitiesMinor:afterPurchaseReturn.liabilitiesMinor,equityMinor:afterPurchaseReturn.equityMinor});
  let loadEvidence=null;
  if(process.env.TRADEBASE_SYNC_LOAD==='1') {
    const before=await read(tx=>tx.getFirstAsync('SELECT COALESCE(MAX(local_sequence),0) AS sequence FROM sync_outbox'));
    const loadStarted=performance.now(); const loadWireStart=wire.length;
    const loadCatalog=[]; const loadInvoices=[];
    for(let index=0;index<100;index++) loadCatalog.push(await createOrUpdateCatalogItem(businessId,{itemType:'service',name:`Load service ${index+1}`,unitId:unit.id,tracksInventory:false,purchasePriceMinor:0,retailPriceMinor:10}));
    for(let index=0;index<100;index++) loadInvoices.push(await postInvoice({...base,operationId:randomUUID(),customerId:customer,items:[{catalogItemId:loadCatalog[index],quantityMilli:1000,unitPriceMinor:10}]}));
    for(let index=0;index<100;index++) await postPayment({...base,operationId:randomUUID(),direction:'in',partyId:customer,financialAccountId:cash.id,amountMinor:10,allocations:[{documentId:loadInvoices[index].id,amountMinor:10}]});
    for(let index=0;index<100;index++) await postExpense({...base,operationId:randomUUID(),title:`Load expense ${index+1}`,expenseAccountKey:'other_expense',financialAccountId:cash.id,amountMinor:1});
    for(let index=0;index<100;index++) await recordOwnerContribution({businessId,operationId:randomUUID(),financialAccountId:cash.id,amountMinor:1,transactionDate:base.transactionDate});
    for(let batch=0;batch<35;batch++) {
      now=Date.now(); await worker().run();
      const remaining=await read(tx=>tx.getFirstAsync("SELECT COUNT(*) AS n FROM sync_outbox WHERE local_sequence>? AND status NOT IN ('confirmed','requires_review','authorization_required','dependency_blocked')",before.sequence));
      if(remaining.n===0) break;
    }
    const loadRows=await read(tx=>tx.getAllAsync('SELECT command_type,status FROM sync_outbox WHERE local_sequence>? ORDER BY local_sequence',before.sequence));
    expect(loadRows).toHaveLength(500); expect(loadRows.every(row=>row.status==='confirmed')).toBe(true);
    const loadServer=JSON.parse(query(`select json_build_object('receipts',(select count(*) from app_private.sync_command_receipts where business_id=${sqlLiteral(businessId)}::uuid),'documents',(select count(*) from public.financial_documents where business_id=${sqlLiteral(businessId)}::uuid),'payments',(select count(*) from public.payments where business_id=${sqlLiteral(businessId)}::uuid),'journals',(select count(*) from public.journal_entries where business_id=${sqlLiteral(businessId)}::uuid))::text`));
    // The golden slice now includes a purchase return before load and the
    // deliberately discrepant customer runs after this count.
    expect(loadServer).toEqual({receipts:514,documents:206,payments:104,journals:411});
    loadEvidence={commands:loadRows.length,byType:loadRows.reduce((counts,row)=>(counts[row.command_type]=(counts[row.command_type]||0)+1,counts),{}),elapsedMs:performance.now()-loadStarted,rpcCount:wire.length-loadWireStart,
      requestBodyBytes:wire.slice(loadWireStart).reduce((n,item)=>n+item.requestBytes,0),responseBodyBytes:wire.slice(loadWireStart).reduce((n,item)=>n+item.responseBytes,0),requestHeaderBytes:wire.slice(loadWireStart).reduce((n,item)=>n+(item.requestHeaderBytes||0),0),responseHeaderBytes:wire.slice(loadWireStart).reduce((n,item)=>n+(item.responseHeaderBytes||0),0),serverCounts:loadServer};
  }
  const beforeOwnerAdjustments = await getFinancialReport(businessId, '2026-12-01', '2026-12-31');
  const bankCreationId = randomUUID();
  const bank = await createFinancialAccount({ ...base, operationId: bankCreationId, name: 'Fixture bank', type: 'bank' });
  const bankEvidence = await read(tx => tx.getFirstAsync('SELECT evidence_json FROM sync_operation_evidence WHERE operation_id=?', bankCreationId));
  expect(JSON.parse(bankEvidence.evidence_json).tables.financial_accounts).toMatchObject([{ id: bank.id, account_type: 'bank' }]);
  const depositId = randomUUID();
  const withdrawalId = randomUUID();
  await postOwnerAdjustment({ ...base, operationId: depositId, financialAccountId: bank.id, kind: 'deposit', amountMinor: 6500, note: 'Owner deposit fixture' });
  await postOwnerAdjustment({ ...base, operationId: withdrawalId, financialAccountId: bank.id, kind: 'withdrawal', amountMinor: 2500, note: 'Owner withdrawal fixture' });
  const transferId = randomUUID();
  const transfer = await postAccountTransfer({ ...base, operationId: transferId, fromAccountId: bank.id, toAccountId: cash.id,
    amountMinor: 1700, note: 'Account transfer fixture' });
  now = Date.now();
  await worker().run();
  const ownerDeliveries = await read(tx => tx.getAllAsync(
    'SELECT operation_id,status FROM sync_outbox WHERE operation_id IN (?,?,?,?) ORDER BY local_sequence', bankCreationId, depositId, withdrawalId, transferId));
  expect(ownerDeliveries).toEqual([
    { operation_id: bankCreationId, status: 'confirmed' },
    { operation_id: depositId, status: 'confirmed' }, { operation_id: withdrawalId, status: 'confirmed' },
    { operation_id: transferId, status: 'confirmed' },
  ]);
  const afterOwnerAdjustments = await getFinancialReport(businessId, '2026-12-01', '2026-12-31');
  expect(afterOwnerAdjustments).toMatchObject({
    closingCashMinor: beforeOwnerAdjustments.closingCashMinor + 4000,
    equityMinor: beforeOwnerAdjustments.equityMinor + 4000,
    profitMinor: beforeOwnerAdjustments.profitMinor,
  });
  const mappedBank = await read(tx => tx.getFirstAsync(`SELECT cloud_entity_id FROM sync_entity_mappings
    WHERE business_id=? AND entity_type='financial_account' AND local_entity_id=?`, businessId, bank.id));
  expect(mappedBank.cloud_entity_id).not.toBe(bank.id);
  const transferMappings = await read(tx => tx.getAllAsync(`SELECT entity_type,local_entity_id,cloud_entity_id FROM sync_entity_mappings
    WHERE business_id=? AND ((entity_type='account_transfer' AND local_entity_id=?) OR (entity_type='journal' AND local_entity_id=?)) ORDER BY entity_type`,
  businessId, transfer.id, transfer.journalId));
  expect(transferMappings).toHaveLength(2);
  expect(transferMappings[0].cloud_entity_id).toBe(transferMappings[1].cloud_entity_id);
  const ownerServer = JSON.parse(query(`select json_build_object(
    'cash', (select sum(l.debit_minor-l.credit_minor) from public.journal_lines l join public.journal_entries j on j.business_id=l.business_id and j.id=l.journal_entry_id
      where l.business_id=${sqlLiteral(businessId)}::uuid and l.account_key='cash' and j.state='posted'),
    'bank', (select json_build_object('name',a.name,'type',a.account_type,'balance',
      (select sum(l.debit_minor-l.credit_minor) from public.journal_lines l where l.business_id=a.business_id and l.financial_account_id=a.id))
      from public.financial_accounts a where a.business_id=${sqlLiteral(businessId)}::uuid and a.id=${sqlLiteral(mappedBank.cloud_entity_id)}::uuid),
    'notes', (select jsonb_object_agg(command,payload->'reason') from app_private.sync_command_receipts
      where business_id=${sqlLiteral(businessId)}::uuid and operation_id in (${sqlLiteral(depositId)}::uuid,${sqlLiteral(withdrawalId)}::uuid,${sqlLiteral(transferId)}::uuid)))::text`));
  expect(ownerServer).toEqual({ cash: afterOwnerAdjustments.closingCashMinor,
    bank: { name: 'Fixture bank', type: 'bank', balance: 2300 },
    notes: { owner_contribution: 'Owner deposit fixture', owner_withdrawal: 'Owner withdrawal fixture', account_transfer: 'Account transfer fixture' } });

  const tamperedCustomer=await createOrUpdateParty(businessId,'customer',{name:'Tamper retained customer'});
  tamperOperationId=(await read(tx=>tx.getFirstAsync("SELECT operation_id FROM sync_outbox WHERE command_type='customer.create' ORDER BY local_sequence DESC LIMIT 1"))).operation_id;
  now=Date.now(); await worker().run();
  const tamperedRow=await read(tx=>tx.getFirstAsync("SELECT operation_id,status,last_error_code FROM sync_outbox WHERE command_type='customer.create' ORDER BY local_sequence DESC LIMIT 1"));
  if(tamperedRow.status!=='requires_review') throw new Error(`Tampered effect was not reconciled: ${JSON.stringify({tamperedRow,allOutbox:await read(tx=>tx.getAllAsync('SELECT command_type,status,last_error_code,local_sequence FROM sync_outbox ORDER BY local_sequence')),issues:await read(tx=>tx.getAllAsync('SELECT operation_id,code,details_json FROM sync_reconciliation_issues')),wire:wire.slice(-8),tamperOperationId})}`);
  expect(tamperedRow).toMatchObject({status:'requires_review',last_error_code:'integrity'});
  const issue=await read(tx=>tx.getFirstAsync('SELECT code,details_json FROM sync_reconciliation_issues WHERE operation_id=?',tamperedRow.operation_id));
  expect(issue.code).toBe('integrity'); expect(JSON.parse(issue.details_json).field).toBe('effects');
  const retainedTamperMapping=await read(tx=>tx.getFirstAsync('SELECT local_entity_id FROM sync_entity_mappings WHERE entity_type=\'customer\' AND local_entity_id=?',tamperedCustomer));
  expect(retainedTamperMapping).toBeNull();
  const local=await read(async tx=>({outbox:await tx.getAllAsync('SELECT operation_id,status,attempt_count,server_receipt_json FROM sync_outbox ORDER BY local_sequence'),mappings:await tx.getAllAsync('SELECT entity_type,local_entity_id,cloud_entity_id FROM sync_entity_mappings WHERE business_id=?',businessId)}));
    const confirmedExpected=19+(loadEvidence?.commands??0);
    expect(local.outbox).toHaveLength(20+(loadEvidence?.commands??0)); expect(local.outbox.filter(x=>x.status==='confirmed')).toHaveLength(confirmedExpected); expect(local.outbox.filter(x=>x.status==='requires_review')).toHaveLength(1);
  expect(local.mappings.length).toBeGreaterThan(8);
  const receiptSummary=wire.filter(item=>[1,2].includes(item.receiptVersion)).map(item=>({operationId:item.operationId,receiptVersion:item.receiptVersion,effects:item.effects,identities:item.identities,records:item.records}));
  expect(receiptSummary.every(item=>[1,2].includes(item.receiptVersion)&&item.effects>0&&item.identities>0)).toBe(true);
  expect(receiptSummary.some(item=>item.receiptVersion===2)).toBe(true);
  const initPosts=wire.filter(item=>item.rpc==='sync_post_command'&&item.operationId===head.operation_id);
  const initReceiptReads=wire.filter(item=>item.rpc==='sync_command_receipt'&&item.operationId===head.operation_id);
  expect(initPosts).toHaveLength(1); expect(initReceiptReads.length).toBeGreaterThanOrEqual(2);
  expect(wire.filter(item=>item.operationId===depositId).map(item=>item.rpc)).toEqual(['sync_command_receipt','sync_post_command']);
  const serverCounts=JSON.parse(query(`select json_build_object('receipts',(select count(*) from app_private.sync_command_receipts where business_id=${sqlLiteral(businessId)}::uuid),'documents',(select count(*) from public.financial_documents where business_id=${sqlLiteral(businessId)}::uuid),'documentTotals',(select json_agg(json_build_object('kind',kind,'total_minor',total_minor) order by kind,total_minor) from public.financial_documents where business_id=${sqlLiteral(businessId)}::uuid),'items',(select count(*) from public.financial_document_items where business_id=${sqlLiteral(businessId)}::uuid),'lineIds',(select count(distinct client_line_id) from public.financial_document_items where business_id=${sqlLiteral(businessId)}::uuid and client_line_id is not null),'duplicateCatalogLines',(select count(*) from (select document_id,catalog_item_id from public.financial_document_items where business_id=${sqlLiteral(businessId)}::uuid group by document_id,catalog_item_id having count(*)>1) d),'payments',(select count(*) from public.payments where business_id=${sqlLiteral(businessId)}::uuid),'paymentTotal',(select sum(amount_minor) from public.payments where business_id=${sqlLiteral(businessId)}::uuid),'journals',(select count(*) from public.journal_entries where business_id=${sqlLiteral(businessId)}::uuid),'stock',(select count(*) from public.stock_movements where business_id=${sqlLiteral(businessId)}::uuid),'stockQuantity',(select sum(quantity_milli) from public.stock_balances where business_id=${sqlLiteral(businessId)}::uuid),'stockValue',(select sum(inventory_value_minor) from public.stock_balances where business_id=${sqlLiteral(businessId)}::uuid))::text`));
    expect(serverCounts).toMatchObject({receipts:19+(loadEvidence?.commands??0),documents:6+(loadEvidence?200:0),items:8+(loadEvidence?100:0),lineIds:5+(loadEvidence?100:0),duplicateCatalogLines:3,payments:4+(loadEvidence?100:0),paymentTotal:3420000+(loadEvidence?1000:0),journals:14+(loadEvidence?400:0),stock:8,stockQuantity:89000});
   if(!loadEvidence) expect(serverCounts.documentTotals).toEqual([{kind:'expense',total_minor:150000},{kind:'invoice',total_minor:120000},{kind:'invoice',total_minor:1200000},{kind:'purchase',total_minor:8000000},{kind:'purchase_return',total_minor:160000},{kind:'sales_return',total_minor:240000}]);
  const operationMetrics=wire.filter(item=>item.rpc==='sync_post_command');
  const responseLoss={operationId:head.operation_id,financialPostCallsForOperation:initPosts.length,receiptReadCallsForOperation:initReceiptReads.length,
    initialPostResponseLost:initPosts.some(item=>item.status==='connection_lost'),confirmedAfterRetry:local.outbox.find(item=>item.operation_id===head.operation_id)?.status==='confirmed',attemptCount:local.outbox.find(item=>item.operation_id===head.operation_id)?.attempt_count};
  expect(responseLoss).toMatchObject({financialPostCallsForOperation:1,initialPostResponseLost:true,confirmedAfterRetry:true,attemptCount:2});
  await localDb.detachAccountDatabase(); await localDb.openAccountDatabase(projectUrl,accountId);
  const afterRestart=await read(async tx=>({confirmed:(await tx.getFirstAsync("SELECT COUNT(*) AS n FROM sync_outbox WHERE status='confirmed'" )).n,review:(await tx.getFirstAsync("SELECT COUNT(*) AS n FROM sync_outbox WHERE status='requires_review'" )).n,mappings:(await tx.getFirstAsync('SELECT COUNT(*) AS n FROM sync_entity_mappings')).n,issues:(await tx.getFirstAsync('SELECT COUNT(*) AS n FROM sync_reconciliation_issues')).n}));
  expect(afterRestart).toEqual({confirmed:confirmedExpected,review:1,mappings:local.mappings.length,issues:1});
  const evidence={kind:'native_postgresql_financial_sync_slice',hosted:false,tls:false,syntheticAuthFixture:true,accountId,businessId,database,endpoint:`http://127.0.0.1:${serverPort}/rpc`,rpcRequestCount:wire.length,sqlCallCount:sqlCalls,
    requestBodyBytes:wire.reduce((n,x)=>n+x.requestBytes,0),requestHeaderBytes:wire.reduce((n,x)=>n+(x.requestHeaderBytes||0),0),responseBodyBytes:wire.reduce((n,x)=>n+x.responseBytes,0),responseHeaderBytes:wire.reduce((n,x)=>n+(x.responseHeaderBytes||0),0),elapsedMs:wire.reduce((n,x)=>n+x.elapsedMs,0),wire,operationMetrics,responseLoss,receiptSummary,localOutbox:local.outbox.map(({server_receipt_json,...row})=>row),localMappingCount:local.mappings.length,afterRestart,serverCounts,goldenReport:golden,cashSaleReport:withCashSale,negativeReceiptValidation:{tamperedCustomerOperationId:tamperedRow.operation_id,status:tamperedRow.status,code:issue.code,discrepancy:JSON.parse(issue.details_json)},
      covered:['business initialization','device registration and local authority persistence','customer and supplier masters','product master','owner deposit and withdrawal','inventory purchase and supplier payment','credit invoice and customer payment','sales and purchase returns with duplicate catalog lines','customer refund from returned customer credit','expense','cash sale compound with covered child','lost post response recovery using the original operation ID','validated effects, retained discrepancy on tampered effect, immutable mappings','restart retention','exact local and PostgreSQL financial report totals including refund and supplier return'],
     load:loadEvidence,omitted:[loadEvidence?'':'100 invoice and 500 mixed load run (set TRADEBASE_SYNC_LOAD=1)','TLS and hosted network'].filter(Boolean)}; fs.writeFileSync(evidencePath,JSON.stringify(evidence,null,2)); process.stdout.write(`Financial sync evidence: ${JSON.stringify(evidence)}\n`);
},process.env.TRADEBASE_SYNC_LOAD==='1'?600000:120000);
