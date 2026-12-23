'use strict';

// This opt-in integration test uses the app's actual local posting services and
// ProductionAdapter. Only Expo's SQLite/crypto host bindings are adapted to Node.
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
  }, __useFreshInstallation: () => { installation++; },
  __cleanup: () => { handles.forEach(db => { if (db.isOpen) db.close(); }); fs.rmSync(directory,{recursive:true,force:true}); } };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID(), CryptoDigestAlgorithm: { SHA256:'sha256' },
  digestStringAsync: async (_,text) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex'),
  digest: async (_,bytes) => Uint8Array.from(jest.requireActual('node:crypto').createHash('sha256').update(bytes).digest()).buffer,
  getRandomBytesAsync: async length => jest.requireActual('node:crypto').randomBytes(length) }));
jest.mock('expo-secure-store', () => {
  const values = new Map();
  return { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1, getItemAsync: async key => values.get(key) ?? null,
    setItemAsync: async (key, value) => { values.set(key, value); } };
});

const http = require('node:http');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const fs = require('node:fs'); const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { createProductionAdapter } = require('../src/sync/productionAdapter');
const { SyncWorker } = require('../src/sync/worker');
const { SyncFailure } = require('../src/sync/types');
const { createOutboxStore } = require('../src/sync/store');
const localDb = require('../src/database/client');
const { createBusiness } = require('../src/services/businessService');
const { createOrUpdateParty, createOrUpdateCatalogItem, createOrUpdateCategory, createOrUpdateUnit, createProductVariant } = require('../src/services/masterDataService');
const { assignPartyCategory, getDocumentPreferences, removeParty, restoreArchivedParty, saveDocumentPreferences } = require('../src/services/masterDataService');
const { archiveCatalogItem, restoreCatalogItem, archiveCategory, restoreCategory } = require('../src/services/masterDataService');
const { postPurchase } = require('../src/services/purchaseService');
const { postInvoice } = require('../src/services/invoiceService');
const { postPayment } = require('../src/services/paymentService');
const { postExpense } = require('../src/services/expenseService');
const { postSalesReturn } = require('../src/services/salesReturnService');
const { postRefund } = require('../src/services/refundService');
const { postPurchaseReturn } = require('../src/services/purchaseReturnService');
const { postOpeningBalance } = require('../src/services/openingBalanceService');
const { settleOpeningBalance, consumeOpeningAdvance } = require('../src/services/openingSettlementService');
const { recordOwnerContribution } = require('../src/services/capitalService');
const { createFinancialAccount, postAccountTransfer, postOwnerAdjustment } = require('../src/services/accountService');
const { getFinancialReport } = require('../src/services/reportService');
const { createProductionPersistence } = require('../src/sync/productionPersistence');
const { postStockChange } = require('../src/services/stockService');
const { createWarehouse } = require('../src/services/warehouseService');
const { closeAccountingPeriod, reopenAccountingPeriod } = require('../src/services/accountingPeriodService');

const pgPort = Number(process.env.TRADEBASE_SYNC_PG_PORT); const pgBin = process.env.TRADEBASE_SYNC_PG_BIN;
const database = process.env.TRADEBASE_SYNC_PG_DB; const evidencePath = process.env.TRADEBASE_SYNC_EVIDENCE;
const psql = path.join(pgBin,'psql.exe'); const password = process.env.PGPASSWORD;
const projectUrl = 'https://sync-harness.invalid';
const accountId = randomUUID(); let sessionId = randomUUID(); const registrationId = randomUUID();
let device; let businessId; let server; let serverPort; let loseNextPost = false; let tamperOperationId = null;
let loseNextReservation = false; let tamperNumberOperationId = null; let losePostForOperation = null;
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
  if (rpc === 'sync_post_reserved_document_v1') return `public.sync_post_reserved_document_v1(${sqlLiteral(args.business_id)}::uuid,${sqlLiteral(args.operation_id)}::uuid,${sqlLiteral(args.command)},${jsonArg(args.payload)},${jsonArg(args.envelope)},${sqlLiteral(args.reservation_id)}::uuid,${sqlLiteral(args.number_value)}::bigint)`;
  if (rpc === 'reserve_sync_document_numbers_v1') return `public.reserve_sync_document_numbers_v1(${sqlLiteral(args.business_id)}::uuid,${sqlLiteral(args.device_id)}::uuid,${Number(args.device_generation)},${sqlLiteral(args.request_id)}::uuid,${sqlLiteral(args.document_type)},${Number(args.batch_size)})`;
  if (rpc === 'sync_document_numbering_status_v1') return `public.sync_document_numbering_status_v1(${sqlLiteral(args.business_id)}::uuid,${sqlLiteral(args.device_id)}::uuid,${Number(args.device_generation)})`;
  if (rpc === 'register_sync_device') return `public.register_sync_device(${sqlLiteral(args.p_business_id)}::uuid,${sqlLiteral(args.p_registration_id)}::uuid,${sqlLiteral(args.p_label)})`;
  if (rpc === 'sync_pilot_eligibility_v1') return `public.sync_pilot_eligibility_v1(${sqlLiteral(args.p_business_id)}::uuid,${sqlLiteral(args.p_device_id)}::uuid,${Number(args.p_device_generation)})`;
  if (rpc === 'sync_pilot_enrollment_status_v1') return `public.sync_pilot_enrollment_status_v1(${sqlLiteral(args.p_business_id)}::uuid,${sqlLiteral(args.p_registration_id)}::uuid,${sqlLiteral(args.p_initialization_operation_id)}::uuid)`;
  const deviceArgs = () => `${sqlLiteral(args.p_business_id)}::uuid,${sqlLiteral(args.p_device_id)}::uuid,${Number(args.p_device_generation)}`;
  if (rpc === 'sync_pilot_enroll_device_proof_v1') return `public.sync_pilot_enroll_device_proof_v1(${deviceArgs()},${sqlLiteral(args.p_key_hex)})`;
  if (rpc === 'sync_pilot_begin_rebind_v1') return `public.sync_pilot_begin_rebind_v1(${deviceArgs()})`;
  if (rpc === 'sync_pilot_finish_rebind_v1') return `public.sync_pilot_finish_rebind_v1(${deviceArgs()},${sqlLiteral(args.p_challenge_id)}::uuid,${sqlLiteral(args.p_proof_hex)})`;
  if (rpc === 'sync_snapshot') return `public.sync_snapshot(${sqlLiteral(args.p_business_id)}::uuid,${sqlLiteral(args.p_device_id)}::uuid,${Number(args.p_generation)},${sqlLiteral(args.p_request_id)}::uuid,${args.p_snapshot_id ? sqlLiteral(args.p_snapshot_id) : 'null'}::uuid,${sqlLiteral(args.p_from_cursor)},${Number(args.p_limit)})`;
  if (rpc === 'approve_sync_device_transfer') return `public.approve_sync_device_transfer(${sqlLiteral(args.p_business_id)}::uuid,${sqlLiteral(args.p_target_device_id)}::uuid,${Number(args.p_expected_generation)},${Number(args.p_expected_frontier)},${args.p_lost_confirmation ? sqlLiteral(args.p_lost_confirmation) : 'null'})`;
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
        if(['sync_post_command','sync_post_reserved_document_v1'].includes(incoming.rpc) &&
          (loseNextPost || (losePostForOperation !== null && incoming.args.operation_id === losePostForOperation))) {
          loseNextPost=false;
          losePostForOperation=null;
          req.socket.destroy();
          return;
        }
        if(incoming.rpc==='reserve_sync_document_numbers_v1'&&loseNextReservation) { loseNextReservation=false; req.socket.destroy(); return; }
        if(incoming.args.operation_id===tamperOperationId&&result!==null) {
          const receipt=result.receipt??result; const entity=receipt.effects?.find(effect=>effect.role==='entity');
          if(!entity) throw new Error(`Receipt entity effect missing: ${JSON.stringify(result)}`);
          const field=Object.keys(entity.values).find(key=>typeof entity.values[key]==='string');
          if(!field) throw new Error(`Receipt entity has no string field: ${JSON.stringify(entity)}`);
          entity.values[field]+=' (tampered response)'; tamperOperationId=null;
        }
        if(incoming.args.operation_id===tamperNumberOperationId&&result!==null) {
          const receipt=result.receipt??result;
          const document=receipt.records?.find(record=>record.table==='financial_documents');
          if(!document?.row.document_number) throw new Error('Receipt document number is missing.');
          document.row.document_number='BAD-000001'; tamperNumberOperationId=null;
        }
        const bytes=Buffer.from(JSON.stringify(result)); res.writeHead(200,{'content-type':'application/json','content-length':bytes.length,'cache-control':'no-store'}); res.end(bytes);
      } catch(error) { res.writeHead(500,{'content-type':'application/json'}).end(JSON.stringify({error:String(error)})); }
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)); serverPort=server.address().port;
});

afterAll(async()=>{ await localDb.detachAccountDatabase().catch(()=>{}); require('expo-sqlite').__cleanup(); if(server) await new Promise(resolve=>server.close(resolve)); });

test('scoped financial pilot enrolls, rebinds its session and delivers durable offline postings', async () => {
  const { createPilotDelivery } = require('../src/sync/pilotDelivery');
  const { loadPilotDevices } = require('../src/sync/pilotEligibility');
  const { prepareInitialPilot } = require('../src/sync/pilotProvisioning');
  const { createProductionDelivery } = require('../src/sync/productionDelivery');
  const { useAccountSessionStore } = require('../src/stores/accountSessionStore');
  const { ReadableStream } = require('node:stream/web');
  const scope = { projectUrl, accountId };
  const account = { url: projectUrl, userId: accountId, revision: 1 };
  const signal = new AbortController().signal;
  const sqlUuid = id => `${sqlLiteral(id)}::uuid`;
  const attest = id => query(`set role service_role; select public.record_sync_pilot_firebase_session_v1(
    ${sqlUuid(id)},${sqlUuid(accountId)},'tradebase-5a52c','synthetic-pilot',clock_timestamp()+interval '1 hour'); reset role;`);
  await localDb.openAccountDatabase(projectUrl, accountId);
  const initializationOperationId = randomUUID();
  const { id } = await createBusiness({
    id: randomUUID(), operationId: initializationOperationId, name: 'Synthetic pilot workspace',
  });
  const membership = { id, name: 'Synthetic pilot workspace', ownerUserId: accountId,
    role: 'owner', currencyCode: 'PKR', archivedAt: null, version: 1, localAvailable: true };
  useAccountSessionStore.setState({ user: { id: accountId }, phase: 'ready', online: true, businesses: [membership] });
  query(`create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
    insert into auth.users(id,email) values(${sqlUuid(accountId)},'pilot-fixture@example.invalid');
    alter table auth.sessions add column if not exists created_at timestamptz not null default clock_timestamp();
    alter table auth.sessions add column if not exists not_after timestamptz;
    insert into auth.sessions(id,user_id,created_at) values(${sqlUuid(sessionId)},${sqlUuid(accountId)},clock_timestamp()-interval '1 minute');
    insert into app_private.firebase_identities(project_id,subject,user_id)
      values('tradebase-5a52c','synthetic-pilot',${sqlUuid(accountId)});
    insert into public.businesses(id,name,owner_user_id) values(${sqlUuid(id)},'Synthetic pilot workspace',${sqlUuid(accountId)});
    insert into public.business_members(business_id,user_id,role,active)
      values(${sqlUuid(id)},${sqlUuid(accountId)},'owner',true);
    insert into app_private.business_creation_operations(user_id,operation_id,business_id,name,currency_code)
      values(${sqlUuid(accountId)},${sqlUuid(initializationOperationId)},${sqlUuid(id)},'Synthetic pilot workspace','PKR');`);
  attest(sessionId);
  let sessionRevision = 1;
  const auth = {
    captureAccount: () => account,
    preparePilotSession: async () => sessionRevision,
    assertAccount: candidate => expect(candidate).toEqual(account),
    async requestSyncRpc(_account, rpc, args, requestSignal) {
      const result = await callRpc(rpc, args, requestSignal).catch(error => {
        process.stderr.write(`Synthetic pilot RPC ${rpc} failed: ${error.message}\n`);
        throw error;
      });
      const bytes = Buffer.from(JSON.stringify(result));
      return {
        ok: true,
        headers: { get: key => ({ 'content-type': 'application/json', 'content-length': String(bytes.length) })[key] },
        body: new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } }),
      };
    },
  };
  const resume = () => prepareInitialPilot({ ...scope, businessId: id,
    initializationOperationId, auth, signal, approvedOnly: true });
  expect(await resume()).toBeNull();
  expect(await read(tx => tx.getFirstAsync('SELECT 1 FROM sync_document_number_authority WHERE business_id=?', id))).toBeNull();
  const installation = await read(tx => tx.getFirstAsync('SELECT installation_id FROM sync_installation WHERE singleton=1'));
  const registrationId = installation.installation_id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  const registrationArgs = { p_business_id: id, p_registration_id: registrationId, p_label: 'TradeBase financial pilot' };
  await expect(callRpc('register_sync_device', registrationArgs, signal)).rejects.toBeDefined();
  expect(query(`select count(*) from app_private.sync_devices where business_id=${sqlUuid(id)}`)).toBe('0');
  query(`insert into app_private.sync_pilot_phone_nomination
    (business_id,account_id,initialization_operation_id,expires_at)
    values(${sqlUuid(id)},${sqlUuid(accountId)},${sqlUuid(initializationOperationId)},clock_timestamp()+interval '2 hours');`);
  await expect(resume()).resolves.toBeNull();
  expect(query(`select candidate_registration_id from app_private.sync_pilot_phone_nomination where business_id=${sqlUuid(id)}`)).toBe(registrationId);
  expect(query(`select count(*) from app_private.sync_devices where business_id=${sqlUuid(id)}`)).toBe('0');
  query(`insert into app_private.sync_pilot_initial_intake
    (business_id,account_id,registration_id,initialization_operation_id,expires_at)
    values(${sqlUuid(id)},${sqlUuid(accountId)},${sqlUuid(registrationId)},${sqlUuid(initializationOperationId)},clock_timestamp()+interval '2 hours');`);
  const statusArgs = { p_business_id: id, p_registration_id: registrationId, p_initialization_operation_id: initializationOperationId };
  for (const key of Object.keys(statusArgs)) {
    expect(await callRpc('sync_pilot_enrollment_status_v1', { ...statusArgs, [key]: randomUUID() }, signal))
      .toMatchObject({ deviceId: null, registrationAllowed: false });
  }
  const active = await resume();
  expect(active).toMatchObject({ active: true, generation: 1 });
  expect(await resume()).toMatchObject({ active: true, deviceId: active.deviceId });
  expect(query(`select count(*) from app_private.sync_device_transfers where business_id=${sqlUuid(id)}`)).toBe('1');
  const sync = async () => {
    const generation = localDb.getAccountScope().generation;
    const readDevices = () => loadPilotDevices(scope, generation, [membership]);
    const { delivery } = createPilotDelivery({ auth, account, devices: await readDevices(), readDevices,
      assertCurrent: () => expect(localDb.getAccountScope().generation).toBe(generation) });
    await new SyncWorker(createOutboxStore(scope), delivery, {
      now: Date.now, random: () => 0, leaseId: randomUUID, maxOperations: 20,
    }).run();
  };
  await sync();
  expect(await read(tx => tx.getFirstAsync('SELECT status FROM sync_outbox WHERE operation_id=?', initializationOperationId)))
    .toMatchObject({ status: 'confirmed' });
  await sync();
  expect(await loadPilotDevices(scope, localDb.getAccountScope().generation, [membership]))
    .toMatchObject([{ initialized: true, hasInitialRanges: true }]);
  let networkState = { isConnected: true, isInternetReachable: true };
  let networkListener;
  jest.doMock('expo-network', () => ({
    getNetworkStateAsync: async () => networkState,
    addNetworkStateListener: listener => {
      networkListener = listener;
      return { remove() { networkListener = null; } };
    },
  }));
  jest.doMock('@/cloud/runtime', () => ({ cloudAuth: auth }));
  jest.doMock('@/services/accountCoordinator', () => ({ resumeOnlineAccount: async () => {
    useAccountSessionStore.setState({ online: true });
  } }));
  const { AppState } = require('react-native');
  const formerAppState = Object.getOwnPropertyDescriptor(AppState, 'currentState');
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  const { startAutomaticSync } = require('../src/sync/runtime');
  const { useAppStore } = require('../src/stores/appStore');
  const { useSyncStatus } = require('../src/sync/status');
  useAppStore.setState({ activeBusinessId: id });
  const waitForSyncState = expected => new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error(`Automatic runtime expected ${expected}, saw ${useSyncStatus.getState().state}`));
    }, 25_000);
    const unsubscribe = useSyncStatus.subscribe(state => {
      if (state.businessId === id && state.state === expected) {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      }
    });
  });
  const unit = await read(tx => tx.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', id));
  const cash = await read(tx => tx.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1', id));
  const customer = await createOrUpdateParty(id, 'customer', { name: 'Synthetic pilot customer' });
  const supplier = await createOrUpdateParty(id, 'supplier', { name: 'Synthetic pilot supplier' });
  const product = await createOrUpdateCatalogItem(id, { itemType: 'product', name: 'Synthetic pilot product',
    unitId: unit.id, tracksInventory: true, purchasePriceMinor: 80000, retailPriceMinor: 120000 });
  const depositId = randomUUID();
  const transactionDate = '2026-12-08';
  const onlineRuntime = startAutomaticSync();
  try {
    const synced = waitForSyncState('synced');
    await recordOwnerContribution({ businessId: id, operationId: depositId, transactionDate,
      financialAccountId: cash.id, amountMinor: 10000000 });
    await synced;
  } finally { onlineRuntime(); }
  expect(await read(tx => tx.getFirstAsync('SELECT status FROM sync_outbox WHERE operation_id=?', depositId)))
    .toMatchObject({ status: 'confirmed' });

  useAccountSessionStore.setState({ online: false });
  const purchase = await postPurchase({ businessId: id, operationId: randomUUID(), transactionDate,
    supplierId: supplier, items: [{ catalogItemId: product, quantityMilli: 100000, unitCostMinor: 80000 }] });
  await postPayment({ businessId: id, operationId: randomUUID(), transactionDate, direction: 'out', partyId: supplier,
    financialAccountId: cash.id, amountMinor: 2000000, allocations: [{ documentId: purchase.id, amountMinor: 2000000 }] });
  const invoiceOperationId = randomUUID();
  const invoice = await postInvoice({ businessId: id, operationId: invoiceOperationId, transactionDate,
    customerId: customer, items: [{ catalogItemId: product, quantityMilli: 10000, unitPriceMinor: 120000 }] });
  await postPayment({ businessId: id, operationId: randomUUID(), transactionDate, direction: 'in', partyId: customer,
    financialAccountId: cash.id, amountMinor: 1200000, allocations: [{ documentId: invoice.id, amountMinor: 1200000 }] });
  await postExpense({ businessId: id, operationId: randomUUID(), transactionDate, title: 'Synthetic pilot expense',
    expenseAccountKey: 'other_expense', financialAccountId: cash.id, amountMinor: 150000 });
  expect(query(`select count(*) from public.financial_documents where business_id=${sqlUuid(id)};`)).toBe('0');
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl, accountId);
  sessionId = randomUUID();
  query(`insert into auth.sessions(id,user_id) values(${sqlUuid(sessionId)},${sqlUuid(accountId)});`);
  attest(sessionId);
  sessionRevision++;
  networkState = { isConnected: false, isInternetReachable: false };
  const reopenRuntime = startAutomaticSync();
  try {
    await waitForSyncState('offline');
    expect(query(`select count(*) from public.financial_documents where business_id=${sqlUuid(id)};`)).toBe('0');
    const synced = waitForSyncState('synced');
    losePostForOperation = invoiceOperationId;
    networkState = { isConnected: true, isInternetReachable: true };
    networkListener(networkState);
    await synced;
  } finally {
    reopenRuntime();
    if (formerAppState) Object.defineProperty(AppState, 'currentState', formerAppState);
    else Reflect.deleteProperty(AppState, 'currentState');
  }
  expect(wire.filter(request => request.rpc === 'sync_pilot_finish_rebind_v1')).toMatchObject([{ status: 200 }]);
  expect(wire.filter(request => request.rpc === 'sync_post_reserved_document_v1' && request.operationId === invoiceOperationId))
    .toMatchObject([{ status: 'connection_lost' }]);
  expect(wire.filter(request => request.rpc === 'sync_command_receipt' && request.operationId === invoiceOperationId))
    .toEqual(expect.arrayContaining([expect.objectContaining({ status: 200, receiptVersion: 2 })]));
  expect(query(`select count(*) from public.operations where business_id=${sqlUuid(id)} and id=${sqlUuid(invoiceOperationId)}`)).toBe('1');
  expect(await read(tx => tx.getAllAsync("SELECT command_type,last_error_code FROM sync_outbox WHERE business_id=? AND status<>'confirmed'", id)))
    .toEqual([]);
  expect(query(`select document_number from public.financial_documents
    where business_id=${sqlUuid(id)} and kind in ('invoice','purchase') order by document_number;`)
    .split(/\r?\n/)).toEqual([invoice.number, purchase.number].sort());
  const local = await getFinancialReport(id, '2026-12-01', '2026-12-31');
  const serverStock = JSON.parse(query(`select jsonb_build_object('quantityMilli',sum(quantity_milli),'valueMinor',sum(inventory_value_minor))
    from public.stock_balances where business_id=${sqlUuid(id)};`));
  const serverBalances = JSON.parse(query(`select jsonb_object_agg(account_key,balance) from (
    select l.account_key,sum(l.debit_minor-l.credit_minor) balance from public.journal_lines l
    join public.journal_entries j on j.business_id=l.business_id and j.id=l.journal_entry_id
    where j.business_id=${sqlUuid(id)} and j.state='posted' group by l.account_key
  ) balances;`));
  expect(local).toMatchObject({ closingCashMinor: 9050000, inventoryValueMinor: 7200000, profitMinor: 250000,
    assetsMinor: 16250000, liabilitiesMinor: 6000000, equityMinor: 10250000 });
  expect(local.stocks).toMatchObject([{ quantityMilli: 90000, valueMinor: 7200000 }]);
  expect(serverStock).toEqual({ quantityMilli: 90000, valueMinor: 7200000 });
  expect(serverBalances).toMatchObject({ cash: 9050000, inventory: 7200000, sales_revenue: -1200000,
    cost_of_goods_sold: 800000, expense: 150000, accounts_receivable: 0, accounts_payable: -6000000, owner_equity: -10000000 });
  const evidence = {
    kind: 'scoped_financial_pilot_worker', migration: '046', hosted: false, tls: false, syntheticAuthFixture: true,
    rpcRequestCount: wire.length,
    requestBodyBytes: wire.reduce((total, request) => total + request.requestBytes, 0),
    responseBodyBytes: wire.reduce((total, request) => total + request.responseBytes, 0),
    offlineDatabaseReopened: true, automaticReconnect: true, onlineCommitWakeup: true, lostInvoiceResponseRecovered: true,
    verifiedDeviceRebind: true, matchedDocumentNumbers: 2, serverStock, financialReportParity: true,
  };
  const recoveryDelivery = createProductionDelivery({ auth, account, acceptedBusinesses: [id] });
  const deviceScope = { businessId: id, deviceId: active.deviceId, generation: 1 };
  await expect(recoveryDelivery.recoverBusinessSnapshot(deviceScope, signal))
    .rejects.toMatchObject({ code: 'existing_local_business_requires_reconciliation' });
  expect(await getFinancialReport(id, '2026-12-01', '2026-12-31')).toEqual(local);
  await localDb.detachAccountDatabase();
  require('expo-sqlite').__useFreshInstallation();
  await localDb.openAccountDatabase(projectUrl, accountId);
  // The loopback server still sees the previously approved reader session.
  // Opening an empty SQLite cache here does not enroll a replacement device.
  const snapshotRequestStart = wire.length;
  let recovery;
  for (let batch = 0; batch < 5; batch++) {
    recovery = await recoveryDelivery.recoverBusinessSnapshot(deviceScope, signal);
    if (recovery.state === 'projection_checked') break;
  }
  expect(recovery).toMatchObject({ state: 'projection_checked', recovery: { ready: false, writable: false, projected: false } });
  const checkpoint = await read(tx => tx.getFirstAsync(
    'SELECT cursor FROM sync_download_checkpoints WHERE business_id=? AND account_id=?', id, accountId));
  expect(checkpoint.cursor).toMatch(/^[1-9][0-9]*$/);
  expect((await read(tx => tx.getFirstAsync('SELECT count(*) AS total FROM sync_server_records WHERE business_id=?', id))).total).toBeGreaterThan(0);
  expect(await read(tx => tx.getFirstAsync('SELECT count(*) AS total FROM sync_outbox'))).toEqual({ total: 0 });
  expect(await read(tx => tx.getFirstAsync('SELECT id FROM businesses WHERE id=?', id))).toBeNull();
  evidence.snapshotRequests = wire.length - snapshotRequestStart;
  evidence.snapshotStayedReadOnly = true;
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  process.stdout.write(`Scoped pilot evidence: ${JSON.stringify(evidence)}\n`);
}, 120000);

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
  const essential=await getFinancialReport(businessId,'2026-12-01','2026-12-31');
  const essentialBalances=Object.fromEntries(essential.trialBalance.map(row=>[row.key,row.balanceMinor]));
  expect(essential).toMatchObject({closingCashMinor:9050000,inventoryValueMinor:7200000,revenueMinor:1200000,
    expenseMinor:950000,profitMinor:250000,assetsMinor:16250000,liabilitiesMinor:6000000,equityMinor:10250000});
  expect(essentialBalances).toMatchObject({cost_of_goods_sold:800000,other_expense:150000,accounts_receivable:0,accounts_payable:-6000000});
  expect(essential.stocks).toMatchObject([{quantityMilli:90000,valueMinor:7200000}]);
  now=Date.now(); await worker().run();
  expect(await read(tx=>tx.getFirstAsync("SELECT count(*) AS pending FROM sync_outbox WHERE business_id=? AND status<>'confirmed'",businessId))).toMatchObject({pending:0});
  const essentialCloud=JSON.parse(query(`select jsonb_build_object(
    'balances',(select jsonb_object_agg(account_key,balance) from
      (select l.account_key,sum(l.debit_minor-l.credit_minor) balance from public.journal_lines l
        join public.journal_entries j on j.business_id=l.business_id and j.id=l.journal_entry_id
        where j.business_id=${sqlLiteral(businessId)}::uuid and j.state='posted' group by l.account_key) lines),
    'stock',(select jsonb_build_object('quantityMilli',sum(quantity_milli),'valueMinor',sum(inventory_value_minor))
      from public.stock_balances where business_id=${sqlLiteral(businessId)}::uuid))::text`));
  expect(essentialCloud).toMatchObject({balances:{cash:9050000,inventory:7200000,sales_revenue:-1200000,
    cost_of_goods_sold:800000,expense:150000,accounts_receivable:0,accounts_payable:-6000000,owner_equity:-10000000},
    stock:{quantityMilli:90000,valueMinor:7200000}});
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

test('opening inventory, fractional stock changes and warehouse transfers reconcile with PostgreSQL', async () => {
  const stockWireStart = wire.length;
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl, accountId);
  const business = await createBusiness({ name: 'Loopback stock parity' });
  const base = { businessId: business.id, transactionDate: '2026-12-08' };
  const cloudBusiness = sqlLiteral(business.id) + '::uuid';
  // Create a separate business while reusing the synthetic authenticated fixture.
  query(`create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
    insert into auth.users(id,email) values(${sqlLiteral(accountId)}::uuid,'sync-harness@example.invalid') on conflict do nothing;
    insert into auth.sessions(id,user_id) values(${sqlLiteral(sessionId)}::uuid,${sqlLiteral(accountId)}::uuid) on conflict do nothing;
    insert into app_private.firebase_identities(project_id,subject,user_id) values('tradebase-5a52c','sync-harness-${accountId}',${sqlLiteral(accountId)}::uuid) on conflict do nothing;
    insert into public.businesses(id,name,owner_user_id) values(${cloudBusiness},'Loopback stock parity',${sqlLiteral(accountId)}::uuid);
    insert into public.business_members(business_id,user_id,role,active) values(${cloudBusiness},${sqlLiteral(accountId)}::uuid,'owner',true);`);
  const signal = new AbortController().signal;
  const registered = await callRpc('register_sync_device', {
    p_business_id: business.id, p_registration_id: randomUUID(), p_label: 'stock integration fixture',
  }, signal);
  await callRpc('approve_sync_device_transfer', {
    p_business_id: business.id, p_target_device_id: registered.deviceId,
    p_expected_generation: Number(registered.generation), p_expected_frontier: Number(registered.frontier),
  }, signal);
  await localDb.inWriteTransaction(tx => tx.runAsync(`INSERT INTO sync_device_authority
    (business_id,account_id,project_url,device_id,generation,state,verified_at) VALUES(?,?,?,?,1,'active',?)`,
  business.id, accountId, projectUrl, registered.deviceId, new Date().toISOString()));

  const scope = { accountId, projectUrl };
  const store = createOutboxStore(scope);
  const adapter = createProductionAdapter({
    scope, assertCurrent() {}, eligibleBusinesses: async () => [business.id], ...createProductionPersistence(), request: callRpc,
  });
  let now = Date.now();
  const sync = () => new SyncWorker(store, adapter, { now: () => now, random: () => 0, leaseId: randomUUID }).run();
  const status = id => read(tx => tx.getFirstAsync(
    'SELECT status,attempt_count,last_error_code FROM sync_outbox WHERE business_id=? AND operation_id=?', business.id, id));
  const mappings = () => read(tx => tx.getAllAsync(`SELECT entity_type,local_entity_id,cloud_entity_id,operation_id,child_role
    FROM sync_entity_mappings WHERE business_id=? ORDER BY entity_type,local_entity_id`, business.id));
  const findCloud = async (type, id) => {
    const identity = (await mappings()).find(row => row.entity_type === type && row.local_entity_id === id);
    expect(identity).toBeDefined();
    return identity.cloud_entity_id;
  };
  const source = await read(tx => tx.getFirstAsync('SELECT id FROM warehouses WHERE business_id=? AND is_default=1', business.id));
  const categoryOperationId = randomUUID();
  const category = await createOrUpdateCategory(business.id, { name: 'Fixture inventory', kind: 'product' }, undefined, categoryOperationId);
  const unitOperationId = randomUUID();
  const unit = await createOrUpdateUnit(business.id, { name: 'Fixture pack unit', shortName: 'fpack' }, undefined, unitOperationId);
  const destination = await createWarehouse({ ...base, operationId: randomUUID(), name: 'Back warehouse', address: 'Stock room', city: 'Lahore' });
  const parentProduct = await createOrUpdateCatalogItem(business.id, {
    itemType: 'product', name: 'Fractional stock fixture', categoryId: category, unitId: unit, tracksInventory: true,
    purchasePriceMinor: 241, retailPriceMinor: 600,
  });
  const variantId = randomUUID();
  const product = await createProductVariant(business.id, parentProduct, {
    label: 'Small pack', sku: 'FIXTURE-SMALL-PACK', purchasePriceMinor: 137, retailPriceMinor: 400,
  }, variantId);
  const customer = await createOrUpdateParty(business.id, 'customer', { name: 'Stock fixture customer' });
  now = Date.now();
  await sync();
  const stock = { ...base, catalogItemId: product, warehouseId: source.id };
  const openingInput = {
    ...base, operationId: randomUUID(), entityType: 'inventory', entityId: product, warehouseId: source.id,
    quantityMilli: 2750, unitCostMinor: 137, amountMinor: 377, reason: 'Counted opening inventory',
  };
  const opening = await postOpeningBalance(openingInput);
  expect(await postOpeningBalance(openingInput)).toEqual(opening);
  now = Date.now();
  loseNextPost = true;
  await sync();
  expect(await status(openingInput.operationId)).toMatchObject({ status: 'retry_scheduled', attempt_count: 1 });
  now += 501;
  await sync();
  expect(await status(openingInput.operationId)).toMatchObject({ status: 'confirmed', attempt_count: 2 });
  const openingWire = wire.slice(stockWireStart).filter(row => row.operationId === openingInput.operationId);
  expect(openingWire.filter(row => row.rpc === 'sync_post_command')).toMatchObject([{ status: 'connection_lost' }]);
  expect(openingWire.filter(row => row.rpc === 'sync_command_receipt')).toHaveLength(2);

  const added = { ...stock, operationId: randomUUID(), mode: 'adjust', reason: 'found', quantityMilli: 750, unitCostMinor: 155, note: 'Found extra units' };
  const removed = { ...stock, operationId: randomUUID(), mode: 'adjust', reason: 'damaged', quantityMilli: -625, note: 'Damaged units' };
  const counted = { ...stock, operationId: randomUUID(), mode: 'reconcile', quantityMilli: 3125, note: 'Physical shelf recount' };
  const transfer = { ...stock, operationId: randomUUID(), mode: 'transfer', destinationWarehouseId: destination.id, quantityMilli: 1125, note: 'Move to back warehouse' };
  for (const [input, value] of [[added, 116], [removed, 88], [counted, 34], [transfer, 158]]) {
    expect(await postStockChange(input)).toMatchObject({ totalMinor: value });
  }
  const saleId = randomUUID();
  await postInvoice({ ...base, operationId: saleId, customerId: customer, warehouseId: destination.id,
    items: [{ catalogItemId: product, quantityMilli: 375, unitPriceMinor: 400 }] });
  now = Date.now();
  await sync();
  const stockOperationIds = [openingInput.operationId, added.operationId, removed.operationId, counted.operationId, transfer.operationId];
  for (const id of [categoryOperationId, unitOperationId, variantId, ...stockOperationIds, saleId]) {
    const state = await status(id);
    if (state?.status !== 'confirmed') {
      const issues = await read(tx => tx.getAllAsync('SELECT code,details_json FROM sync_reconciliation_issues WHERE operation_id=?', id));
      throw new Error(`Stock operation did not reconcile: ${JSON.stringify({ id, state, issues, wire: wire.slice(stockWireStart) })}`);
    }
  }

  const cloudProduct = await findCloud('catalog_item', product);
  const cloudParentProduct = await findCloud('catalog_item', parentProduct);
  const cloudCategory = await findCloud('category', category);
  const cloudUnit = await findCloud('unit', unit);
  const serverReferences = JSON.parse(query(`select jsonb_build_object('category',c.name,'unit',u.short_name,
    'products',(select count(*) from public.catalog_items i where i.business_id=c.business_id and i.category_id=c.id and i.unit_id=u.id
      and i.id in (${sqlLiteral(cloudProduct)}::uuid,${sqlLiteral(cloudParentProduct)}::uuid)))
    from public.categories c join public.units u on u.business_id=c.business_id
    where c.business_id=${cloudBusiness} and c.id=${sqlLiteral(cloudCategory)}::uuid and u.id=${sqlLiteral(cloudUnit)}::uuid`));
  expect(serverReferences).toEqual({ category: 'Fixture inventory', unit: 'fpack', products: 2 });
  expect(cloudParentProduct).not.toBe(cloudProduct);
  const cloudVariantLink = await findCloud('catalog_variant_link', product);
  expect(cloudVariantLink).not.toBe(cloudProduct);
  const serverVariant = JSON.parse(query(`select jsonb_build_object('id',id,'parent',parent_catalog_item_id,'child',child_catalog_item_id,'label',label)
    from public.catalog_variant_links where business_id=${cloudBusiness} and child_catalog_item_id=${sqlLiteral(cloudProduct)}::uuid`));
  expect(serverVariant).toEqual({ id: cloudVariantLink, parent: cloudParentProduct, child: cloudProduct, label: 'Small pack' });
  expect(query(`select count(*) from public.stock_movements where business_id=${cloudBusiness} and catalog_item_id=${sqlLiteral(cloudParentProduct)}::uuid`)).toBe('0');
  const cloudSource = await findCloud('warehouse', source.id);
  const cloudDestination = await findCloud('warehouse', destination.id);
  expect(cloudSource).not.toBe(cloudDestination);
  const cloudCustomer = await findCloud('customer', customer);
  const localBalance = await getFinancialReport(business.id, '2026-12-01', '2026-12-31');
  expect(localBalance).toMatchObject({
    closingCashMinor: 0, inventoryValueMinor: 386, revenueMinor: 300, expenseMinor: 141,
    profitMinor: 159, assetsMinor: 536, liabilitiesMinor: 0, equityMinor: 536, debitMinor: 818, creditMinor: 818,
    partyBalances: [{ partyType: 'customer', partyId: customer, accountKey: 'accounts_receivable', balanceMinor: 150 }],
  });

  const serverPositions = JSON.parse(query(`select jsonb_object_agg(warehouse_id,jsonb_build_object('quantityMilli',quantity_milli,'valueMinor',inventory_value_minor))
    from public.stock_balances where business_id=${cloudBusiness} and catalog_item_id=${sqlLiteral(cloudProduct)}::uuid`));
  expect(serverPositions).toEqual({
    [cloudSource]: { quantityMilli: 2000, valueMinor: 281 },
    [cloudDestination]: { quantityMilli: 750, valueMinor: 105 },
  });
  expect(localBalance.stocks).toEqual(expect.arrayContaining([
    { productId: product, warehouseId: source.id, ...serverPositions[cloudSource] },
    { productId: product, warehouseId: destination.id, ...serverPositions[cloudDestination] },
  ]));
  expect(localBalance.stocks).toHaveLength(2);
  const serverLedger = JSON.parse(query(`select jsonb_object_agg(account_key,jsonb_build_array(debit,credit)) from (
    select l.account_key,sum(l.debit_minor) as debit,sum(l.credit_minor) as credit
    from public.journal_entries j join public.journal_lines l on l.business_id=j.business_id and l.journal_entry_id=j.id
    where j.business_id=${cloudBusiness} and j.state='posted' group by l.account_key
  ) ledger`));
  const localLedger = Object.fromEntries(localBalance.trialBalance.filter(row => row.debitMinor || row.creditMinor)
    .map(row => [row.key === 'opening_balance_equity' ? 'owner_equity' : row.key, [row.debitMinor, row.creditMinor]]));
  expect(serverLedger).toEqual(localLedger);
  expect(query(`select party_id from public.journal_lines where business_id=${cloudBusiness} and account_key='accounts_receivable'`)).toBe(cloudCustomer);
  expect(query(`select count(*) from public.journal_entries where business_id=${cloudBusiness} and operation_id=${sqlLiteral(transfer.operationId)}::uuid`)).toBe('0');

  const serverMovements = JSON.parse(query(`select jsonb_object_agg(id,jsonb_build_object(
    'operationId',operation_id,'warehouseId',warehouse_id,'catalogId',catalog_item_id,
    'quantity',quantity_delta_milli,'value',value_delta_minor))
    from public.stock_movements where business_id=${cloudBusiness}`));
  const localMovements = await read(tx => tx.getAllAsync(`SELECT id,operation_id,warehouse_id,quantity_delta_milli,value_delta_minor
    FROM stock_movements WHERE business_id=? AND catalog_item_id=? ORDER BY created_at,id`, business.id, product));
  expect(localMovements).toHaveLength(7);
  expect(Object.keys(serverMovements)).toHaveLength(7);
  const movementMappings = (await mappings()).filter(row => row.entity_type === 'stock_movement' && stockOperationIds.includes(row.operation_id));
  expect(movementMappings).toHaveLength(6);
  for (const mapping of movementMappings) {
    const local = localMovements.find(row => row.id === mapping.local_entity_id);
    const warehouseId = local.warehouse_id === source.id ? cloudSource : cloudDestination;
    expect(mapping.child_role).toBe(`stock:${cloudProduct}:${warehouseId}`);
    expect(serverMovements[mapping.cloud_entity_id]).toEqual({
      operationId: mapping.operation_id, warehouseId, catalogId: cloudProduct,
      quantity: local.quantity_delta_milli, value: local.value_delta_minor,
    });
  }
  const transferMoves = localMovements.filter(row => row.operation_id === transfer.operationId);
  expect(transferMoves).toEqual(expect.arrayContaining([
    expect.objectContaining({ warehouse_id: source.id, quantity_delta_milli: -1125, value_delta_minor: -158 }),
    expect.objectContaining({ warehouse_id: destination.id, quantity_delta_milli: 1125, value_delta_minor: 158 }),
  ]));

  const preparedRow = await read(tx => tx.getFirstAsync(
    'SELECT prepared_json FROM sync_prepared_commands WHERE business_id=? AND operation_id=?', business.id, openingInput.operationId));
  const preparedOpening = JSON.parse(preparedRow.prepared_json);
  const openingArgs = {
    business_id: business.id, operation_id: openingInput.operationId,
    command: preparedOpening.command, payload: preparedOpening.payload, envelope: preparedOpening.envelope,
  };
  const sealed = await callRpc('sync_command_receipt', {
    business_id: business.id, operation_id: openingInput.operationId, device_id: registered.deviceId, device_generation: 1,
  }, signal);
  expect(await callRpc('sync_post_command', openingArgs, signal)).toEqual(sealed);
  const duplicateOpeningId = randomUUID();
  await expect(postOpeningBalance({ ...openingInput, operationId: duplicateOpeningId })).rejects.toThrow(/already/i);
  await expect(callRpc('sync_post_command', {
    ...openingArgs, operation_id: duplicateOpeningId,
    envelope: { ...openingArgs.envelope, operationId: duplicateOpeningId, bindings: [] },
  }, signal)).rejects.toThrow(/opening stock/i);

  const insufficientId = randomUUID();
  await expect(postStockChange({ ...removed, operationId: insufficientId, quantityMilli: -2001 })).rejects.toThrow(/available stock/i);
  const adjustmentRow = await read(tx => tx.getFirstAsync(
    'SELECT prepared_json FROM sync_prepared_commands WHERE business_id=? AND operation_id=?', business.id, removed.operationId));
  const preparedAdjustment = JSON.parse(adjustmentRow.prepared_json);
  const rejectedArgs = {
    business_id: business.id, operation_id: insufficientId, command: preparedAdjustment.command,
    payload: { ...preparedAdjustment.payload, quantity_milli: -2001 },
    envelope: { ...preparedAdjustment.envelope, operationId: insufficientId, bindings: [] },
  };
  await expect(callRpc('sync_post_command', rejectedArgs, signal)).rejects.toThrow(/insufficient stock/i);
  const stockConflictId = randomUUID();
  await expect(callRpc('sync_post_command', {
    ...rejectedArgs, operation_id: stockConflictId,
    payload: {
      ...preparedAdjustment.payload,
      quantity_milli: -100,
      expected_movements: preparedAdjustment.payload.expected_movements.map(effect => ({
        ...effect, values: { ...effect.values, quantity_delta_milli: -100, value_delta_minor: -15 },
      })),
    },
    envelope: { ...rejectedArgs.envelope, operationId: stockConflictId },
  }, signal)).rejects.toThrow(/stock effects differ/i);
  const stockPositionConflictId = randomUUID();
  expect(preparedAdjustment.payload.expected_positions).toHaveLength(1);
  await expect(callRpc('sync_post_command', {
    ...rejectedArgs, operation_id: stockPositionConflictId,
    payload: {
      ...preparedAdjustment.payload,
      quantity_milli: -100,
      expected_movements: preparedAdjustment.payload.expected_movements.map(effect => ({
        ...effect, values: { ...effect.values, quantity_delta_milli: -100, value_delta_minor: -14 },
      })),
      expected_positions: preparedAdjustment.payload.expected_positions.map(position => ({
        ...position, values: { ...position.values, quantity_milli: 1900, inventory_value_minor: 268 },
      })),
    },
    envelope: { ...rejectedArgs.envelope, operationId: stockPositionConflictId },
  }, signal)).rejects.toThrow(/stock positions differ/i);

  const lockedDate = '2026-12-09';
  const lockedId = randomUUID();
  const closeInput = { businessId: business.id, operationId: randomUUID(), startDate: lockedDate, endDate: lockedDate,
    authorityName: 'Fixture owner', reason: 'Close stock fixture period', confirmation: `CLOSE ${lockedDate} ${lockedDate}` };
  const period = await closeAccountingPeriod(closeInput);
  now = Date.now();
  await sync();
  expect(await status(closeInput.operationId)).toMatchObject({ status: 'confirmed' });
  const closed = JSON.parse(query(`select to_jsonb(a) from public.accounting_periods a where business_id=${cloudBusiness}`));
  expect(closed).toMatchObject({ status: 'closed', reason: closeInput.reason, created_at: expect.any(String),
    closed_at: expect.any(String), reopened_at: null });
  await expect(postStockChange({ ...added, operationId: lockedId, transactionDate: lockedDate })).rejects.toThrow(/closed/i);
  await expect(callRpc('sync_post_command', {
    ...rejectedArgs, operation_id: lockedId,
    payload: { ...preparedAdjustment.payload, transaction_date: lockedDate, quantity_milli: -1 },
    envelope: { ...rejectedArgs.envelope, operationId: lockedId },
  }, signal)).rejects.toThrow(/closed/i);
  const rejectedSql = [duplicateOpeningId, insufficientId, stockConflictId, stockPositionConflictId, lockedId]
    .map(id => sqlLiteral(id) + '::uuid').join(',');
  expect(query(`select count(*) from public.operations where business_id=${cloudBusiness} and id in (${rejectedSql})`)).toBe('0');
  expect(query(`select count(*) from public.stock_movements where business_id=${cloudBusiness}`)).toBe('7');
  expect(JSON.parse(query(`select jsonb_object_agg(warehouse_id,jsonb_build_object('quantityMilli',quantity_milli,'valueMinor',inventory_value_minor))
    from public.stock_balances where business_id=${cloudBusiness} and catalog_item_id=${sqlLiteral(cloudProduct)}::uuid`))).toEqual(serverPositions);
  for (const id of [duplicateOpeningId, insufficientId, lockedId]) expect(await status(id)).toBeNull();

  const reopenId = randomUUID();
  await reopenAccountingPeriod({ businessId: business.id, operationId: reopenId, periodId: period.id,
    authorityName: 'Fixture owner', reason: 'Reopen stock fixture period', confirmation: `REOPEN ${lockedDate} ${lockedDate}` });
  now = Date.now();
  await sync();
  expect(await status(reopenId)).toMatchObject({ status: 'confirmed' });
  const reopened = JSON.parse(query(`select to_jsonb(a) from public.accounting_periods a where business_id=${cloudBusiness}`));
  expect(reopened).toMatchObject({ id: closed.id, status: 'reopened', created_at: closed.created_at,
    closed_at: closed.closed_at, reopened_at: expect.any(String) });
  const original = await callRpc('sync_command_receipt', { business_id: business.id, operation_id: closeInput.operationId,
    device_id: registered.deviceId, device_generation: 1 }, signal);
  expect(original.effects).toContainEqual({ role: 'period', values: {
    start_date: lockedDate, end_date: lockedDate, status: 'closed', reason: closeInput.reason,
  } });
  const wrongCloseId = randomUUID();
  await expect(callRpc('sync_post_command', {
    business_id: business.id, operation_id: wrongCloseId, command: original.command,
    payload: { ...original.payload, expected_period_id: randomUUID() }, envelope: { ...original.envelope, operationId: wrongCloseId },
  }, signal)).rejects.toThrow(/period identity differs/i);
  expect(query(`select status from public.accounting_periods where business_id=${cloudBusiness}`)).toBe('reopened');
  const recloseId = randomUUID();
  await closeAccountingPeriod({ ...closeInput, operationId: recloseId, reason: 'Re-close stock fixture period' });
  now = Date.now();
  await sync();
  expect(await status(recloseId)).toMatchObject({ status: 'confirmed' });
  expect(JSON.parse(query(`select to_jsonb(a) from public.accounting_periods a where business_id=${cloudBusiness}`)))
    .toMatchObject({ id: closed.id, status: 'closed' });

  const beforeReopen = await mappings();
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl, accountId);
  expect(await mappings()).toEqual(beforeReopen);
  expect(await getFinancialReport(business.id, '2026-12-01', '2026-12-31')).toEqual(localBalance);
  const evidence = fs.existsSync(evidencePath) ? JSON.parse(fs.readFileSync(evidencePath, 'utf8')) : {};
  evidence.stock = { stockOperations: stockOperationIds.length, stockMovementMappings: movementMappings.length,
    ledgerDebitsMinor: localBalance.debitMinor, ledgerCreditsMinor: localBalance.creditMinor,
    stockPositions: Object.values(serverPositions), confirmedAfterRestart: true, stockRejectedCases: 5,
    lostPostRecovered: true, duplicateOpeningReplay: true, distinctVariantIdentity: true, mappedCatalogReferences: 2,
    periodCloseReopen: true };
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  process.stdout.write(`Stock parity evidence: ${JSON.stringify(evidence.stock)}\n`);
}, 120000);

test('opening balances, debt settlements and noncash advance applications preserve financial parity', async () => {
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl, accountId);
  const business = await createBusiness({ name: 'Loopback opening balances' });
  const openingBusiness = sqlLiteral(business.id) + '::uuid';
  const openingActor = sqlLiteral(accountId) + '::uuid';
  query(`create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
    insert into auth.users(id,email) values(${openingActor},'sync-harness@example.invalid') on conflict do nothing;
    insert into auth.sessions(id,user_id) values(${sqlLiteral(sessionId)}::uuid,${openingActor}) on conflict do nothing;
    insert into app_private.firebase_identities(project_id,subject,user_id)
      values('tradebase-5a52c','sync-harness-${accountId}',${openingActor}) on conflict do nothing;
    insert into public.businesses(id,name,owner_user_id) values(${openingBusiness},'Loopback opening balances',${openingActor});
    insert into public.business_members(business_id,user_id,role,active) values(${openingBusiness},${openingActor},'owner',true);`);
  const signal = new AbortController().signal;
  const registered = await callRpc('register_sync_device', { p_business_id: business.id, p_registration_id: randomUUID(), p_label: 'Opening balance fixture' }, signal);
  const deviceId = registered.deviceId;
  await callRpc('approve_sync_device_transfer', { p_business_id: business.id, p_target_device_id: deviceId,
    p_expected_generation: Number(registered.generation), p_expected_frontier: Number(registered.frontier) }, signal);
  await localDb.inWriteTransaction(tx => tx.runAsync(`INSERT INTO sync_device_authority
    (business_id,account_id,project_url,device_id,generation,state,verified_at) VALUES(?,?,?,?,1,'active',?)`,
    business.id, accountId, projectUrl, deviceId, new Date().toISOString()));
  const scope = { accountId, projectUrl };
  const store = createOutboxStore(scope);
  const adapter = createProductionAdapter({ scope, assertCurrent() {}, eligibleBusinesses: async () => [business.id],
    ...createProductionPersistence(), request: callRpc });
  let now = Date.now();
  const worker = () => new SyncWorker(store, adapter, { now: () => now, random: () => 0, leaseId: randomUUID, maxOperations: 20 });
  const date = '2026-12-08';
  const base = { businessId: business.id, transactionDate: date };
  const cash = await read(tx => tx.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1', business.id));
  const unit = await read(tx => tx.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', business.id));
  const bank = await createFinancialAccount({ ...base, operationId: randomUUID(), name: 'Opening bank', type: 'bank' });
  const wallet = await createFinancialAccount({ ...base, operationId: randomUUID(), name: 'Opening wallet', type: 'wallet' });
  const customer = await createOrUpdateParty(business.id, 'customer', { name: 'Prior customer debtor' });
  const supplier = await createOrUpdateParty(business.id, 'supplier', { name: 'Prior supplier creditor' });
  const creditCustomer = await createOrUpdateParty(business.id, 'customer', { name: 'Opening customer advance' });
  const creditSupplier = await createOrUpdateParty(business.id, 'supplier', { name: 'Opening supplier advance' });
  const zeroCustomer = await createOrUpdateParty(business.id, 'customer', { name: 'Prior customer zero balance' });
  const service = await createOrUpdateCatalogItem(business.id, { itemType: 'service', name: 'Opening fixture service', unitId: unit.id, tracksInventory: false });
  const product = await createOrUpdateCatalogItem(business.id, { itemType: 'product', name: 'Opening fixture stock', unitId: unit.id, tracksInventory: true });
  await worker().run();

  const openingInput = (entityType, entityId, amountMinor, reason) => ({
    ...base, operationId: randomUUID(), entityType, entityId, amountMinor, reason,
  });
  const cashInput = openingInput('account', cash.id, 1600, 'Opening cash count');
  const cashOpening = await postOpeningBalance(cashInput);
  const walletOpening = openingInput('account', wallet.id, 0, 'Empty opening wallet');
  const zeroPartyOpening = openingInput('customer', zeroCustomer, 0, 'Zero historical debt');
  await postOpeningBalance(openingInput('account', bank.id, 4000, 'Opening bank statement'));
  expect((await postOpeningBalance(walletOpening)).journalId).toBeNull();
  expect((await postOpeningBalance(zeroPartyOpening)).journalId).toBeNull();
  const customerOpening = await postOpeningBalance(openingInput('customer', customer, 350, 'Opening receivable'));
  const supplierOpening = await postOpeningBalance(openingInput('supplier', supplier, 200, 'Opening payable'));
  const customerAdvance = await postOpeningBalance(openingInput('customer', creditCustomer, -120, 'Opening customer credit'));
  const supplierAdvance = await postOpeningBalance(openingInput('supplier', creditSupplier, -80, 'Opening supplier credit'));
  const settling = (openingBalanceId, financialAccountId, amountMinor, reason) => ({
    ...base, operationId: randomUUID(), openingBalanceId, financialAccountId, amountMinor, reason,
  });
  const receiveOpening = settling(customerOpening.id, cash.id, 130, 'Historical receivable payment');
  const payOpening = settling(supplierOpening.id, cash.id, 75, 'Historical payable payment');
  await settleOpeningBalance(receiveOpening);
  await settleOpeningBalance(payOpening);
  const invoice = await postInvoice({ ...base, operationId: randomUUID(), customerId: creditCustomer,
    items: [{ catalogItemId: service, quantityMilli: 1000, unitPriceMinor: 200 }] });
  const purchase = await postPurchase({ ...base, operationId: randomUUID(), supplierId: creditSupplier,
    items: [{ catalogItemId: product, quantityMilli: 1000, unitCostMinor: 100 }] });
  const useCustomerCredit = { ...settling(customerAdvance.id, cash.id, 70, 'Use customer opening advance'), documentId: invoice.id };
  const useSupplierCredit = { ...settling(supplierAdvance.id, bank.id, 30, 'Use supplier opening advance'), documentId: purchase.id };
  await consumeOpeningAdvance(useCustomerCredit);
  await consumeOpeningAdvance(useSupplierCredit);
  expect(await postOpeningBalance(cashInput)).toEqual(cashOpening);
  const queued = () => read(tx => tx.getAllAsync('SELECT operation_id,status,last_error_code FROM sync_outbox WHERE business_id=? ORDER BY local_sequence', business.id));
  loseNextPost = true;
  await worker().run();
  expect((await queued()).find(row => row.operation_id === cashInput.operationId)).toMatchObject({ status: 'retry_scheduled' });
  now += 501;
  await worker().run();
  const remaining = (await queued()).filter(row => row.status !== 'confirmed');
  if (remaining.length) {
    const issues = await read(tx => tx.getAllAsync('SELECT operation_id,code,details_json FROM sync_reconciliation_issues WHERE business_id=?', business.id));
    throw new Error(`Opening balance delivery discrepancy: ${JSON.stringify({ remaining, issues, last: wire.slice(-5) })}`);
  }
  expect(wire.filter(entry => entry.operationId === cashInput.operationId && entry.rpc === 'sync_post_command')).toHaveLength(1);
  const openingReceiptArgs = { business_id: business.id, operation_id: cashInput.operationId, device_id: deviceId, device_generation: 1 };
  const receipt = await callRpc('sync_command_receipt', openingReceiptArgs, signal);
  expect(await callRpc('sync_post_command', { business_id: business.id, operation_id: cashInput.operationId,
    command: receipt.command, payload: receipt.payload, envelope: receipt.envelope }, signal)).toEqual(receipt);

  const report = await getFinancialReport(business.id, '2026-12-01', '2026-12-31');
  expect(report).toMatchObject({ closingCashMinor: 5655, inventoryValueMinor: 100, assetsMinor: 6155,
    liabilitiesMinor: 245, equityMinor: 5910, profitMinor: 200, debitMinor: 6955, creditMinor: 6955 });
  const ledger = JSON.parse(query(`select jsonb_object_agg(account_key,jsonb_build_object('debit',debit,'credit',credit))
    from (select l.account_key,sum(l.debit_minor) debit,sum(l.credit_minor) credit from public.journal_lines l
      join public.journal_entries j on j.business_id=l.business_id and j.id=l.journal_entry_id
      where l.business_id=${openingBusiness} and j.state='posted' group by l.account_key) x`));
  const localLedger = {};
  for (const line of report.trialBalance.filter(line => line.debitMinor !== 0 || line.creditMinor !== 0)) {
    const key = line.key === 'opening_balance_equity' ? 'owner_equity' : line.key === 'cash' || line.key.startsWith('financial_') ? 'cash' : line.key;
    const balance = localLedger[key] ?? { debit: 0, credit: 0 };
    localLedger[key] = { debit: balance.debit + line.debitMinor, credit: balance.credit + line.creditMinor };
  }
  expect(ledger).toEqual(localLedger);
  expect(query(`select count(*) from public.journal_entries where business_id=${openingBusiness}`)).toBe('12');
  expect(query(`select count(*) from public.payments where business_id=${openingBusiness} and opening_id is not null`)).toBe('4');
  const zeroIds = [walletOpening.operationId, zeroPartyOpening.operationId].map(id => sqlLiteral(id) + '::uuid').join(',');
  expect(query(`select count(*) from public.journal_entries where business_id=${openingBusiness} and operation_id in (${zeroIds})`)).toBe('0');
  expect(query(`select count(*) from public.operations where business_id=${openingBusiness} and id in (${zeroIds})`)).toBe('2');
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl, accountId);
  expect(await getFinancialReport(business.id, '2026-12-01', '2026-12-31')).toEqual(report);
  expect((await queued()).every(row => row.status === 'confirmed')).toBe(true);
  const evidence = fs.existsSync(evidencePath) ? JSON.parse(fs.readFileSync(evidencePath, 'utf8')) : {};
  evidence.openingBalances = { openingEntries: 8, cashSettlements: 2, advanceApplications: 2, journalCount: 12,
    reportParity: true, restartParity: true, lostResponseRecovered: true, exactReplay: true };
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  process.stdout.write(`Opening balance parity evidence: ${JSON.stringify(evidence.openingBalances)}\n`);
}, 120000);

test('offline customer and supplier edits preserve exact revisions and reject stale profiles', async () => {
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl, accountId);
  const business = await createBusiness({ name: 'Loopback party edits' });
  const businessKey = sqlLiteral(business.id) + '::uuid';
  const actorKey = sqlLiteral(accountId) + '::uuid';
  query(`create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
    insert into auth.users(id,email) values(${actorKey},'sync-harness@example.invalid') on conflict do nothing;
    insert into auth.sessions(id,user_id) values(${sqlLiteral(sessionId)}::uuid,${actorKey}) on conflict do nothing;
    insert into app_private.firebase_identities(project_id,subject,user_id)
      values('tradebase-5a52c','sync-harness-${accountId}',${actorKey}) on conflict do nothing;
    insert into public.businesses(id,name,owner_user_id) values(${businessKey},'Loopback party edits',${actorKey});
    insert into public.business_members(business_id,user_id,role,active) values(${businessKey},${actorKey},'owner',true);`);
  const signal = new AbortController().signal;
  const registered = await callRpc('register_sync_device', { p_business_id: business.id, p_registration_id: randomUUID(), p_label: 'Party edit fixture' }, signal);
  await callRpc('approve_sync_device_transfer', { p_business_id: business.id, p_target_device_id: registered.deviceId,
    p_expected_generation: Number(registered.generation), p_expected_frontier: Number(registered.frontier) }, signal);
  await localDb.inWriteTransaction(tx => tx.runAsync(`INSERT INTO sync_device_authority
    (business_id,account_id,project_url,device_id,generation,state,verified_at) VALUES(?,?,?,?,1,'active',?)`,
    business.id, accountId, projectUrl, registered.deviceId, new Date().toISOString()));

  let now = Date.now();
  const scope = { accountId, projectUrl };
  const sync = async () => {
    const adapter = createProductionAdapter({ scope, assertCurrent() {}, eligibleBusinesses: async () => [business.id],
      ...createProductionPersistence(), request: async (...args) => {
        try { return await callRpc(...args); }
        catch (error) {
          // The harness exposes PostgreSQL errors. The production HTTP client
          // classifies a rejected update as a validation failure.
          if (/profile.*(?:conflict|changed)|master version conflict/i.test(error.message)) throw new SyncFailure('validation');
          throw error;
        }
      } });
    await new SyncWorker(createOutboxStore(scope), adapter, { now: () => now, random: () => 0, leaseId: randomUUID }).run();
  };
  const status = operationId => read(tx => tx.getFirstAsync(
    'SELECT status,attempt_count,last_error_code FROM sync_outbox WHERE operation_id=? AND business_id=?', operationId, business.id));
  const receipt = operationId => callRpc('sync_command_receipt', { business_id: business.id, operation_id: operationId,
    device_id: registered.deviceId, device_generation: 1 }, signal);
  const lookup = (kind, id) => read(tx => tx.getFirstAsync(
    'SELECT cloud_entity_id FROM sync_entity_mappings WHERE business_id=? AND entity_type=? AND local_entity_id=?', business.id, kind, id));
  const localReport = () => getFinancialReport(business.id, '2026-12-01', '2026-12-31');
  const ledger = () => query(`select jsonb_agg(to_jsonb(line) order by id) from public.journal_lines line where business_id=${businessKey}`);

  const cases = [
    { kind: 'customer', table: 'customers', openingMinor: 360, name: 'Offline buyer',
      profile: { phone: '1001', address: 'Buyer street', city: 'Karachi', email: 'buyer@example.invalid',
        contactPerson: 'Buyer contact', notes: 'Buyer notes', creditLimitMinor: 7000, creditDays: 30 } },
    { kind: 'supplier', table: 'suppliers', openingMinor: 240, name: 'Offline supplier',
      profile: { phone: '1002', address: 'Supplier street', city: 'Lahore', email: 'supply@example.invalid',
        contactPerson: 'Supplier contact', notes: 'Supplier notes', paymentTermsDays: 14 } },
  ];
  for (const item of cases) {
    item.id = await createOrUpdateParty(business.id, item.kind, { name: item.name, ...item.profile });
    await postOpeningBalance({ businessId: business.id, operationId: randomUUID(), transactionDate: '2026-12-08',
      entityType: item.kind, entityId: item.id, amountMinor: item.openingMinor, reason: 'Fixture opening debt' });
  }
  now = Date.now();
  await sync();
  const baseline = await localReport();
  const originalLedger = ledger();
  expect(baseline.debitMinor).toBe(600);
  expect(baseline.creditMinor).toBe(600);
  expect(query(`select count(*) from public.journal_entries where business_id=${businessKey}`)).toBe('2');

  for (const item of cases) {
    item.cloudId = (await lookup(item.kind, item.id)).cloud_entity_id;
    item.firstId = randomUUID();
    item.secondId = randomUUID();
    item.first = { ...item.profile, name: `${item.name} Trading` };
    item.second = { ...item.first, phone: `${item.profile.phone}9`, notes: `${item.kind} updated offline` };
    expect(await createOrUpdateParty(business.id, item.kind, item.first, item.id, item.firstId)).toBe(item.id);
    expect(await createOrUpdateParty(business.id, item.kind, item.second, item.id, item.secondId)).toBe(item.id);
    expect(await createOrUpdateParty(business.id, item.kind, item.first, item.id, item.firstId)).toBe(item.id);
    await expect(createOrUpdateParty(business.id, item.kind, { ...item.first, name: 'ID collision' }, item.id, item.firstId))
      .rejects.toThrow(/operation/i);
  }
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl, accountId);
  now = Date.now();
  loseNextPost = true;
  await sync();
  expect(await status(cases[0].firstId)).toMatchObject({ status: 'retry_scheduled', attempt_count: 1 });
  now += 501;
  await sync();
  expect(wire.filter(call => call.operationId === cases[0].firstId && call.rpc === 'sync_post_command')).toHaveLength(1);

  for (const item of cases) {
    expect(await status(item.firstId)).toMatchObject({ status: 'confirmed' });
    expect(await status(item.secondId)).toMatchObject({ status: 'confirmed' });
    const firstReceipt = await receipt(item.firstId);
    const secondReceipt = await receipt(item.secondId);
    const partyRecord = sealed => sealed.records.find(record => record.table === item.table).row;
    expect(firstReceipt.payload.expected).toMatchObject({ name: item.name, phone: item.profile.phone });
    expect(secondReceipt.payload.expected).toMatchObject({ name: item.first.name, phone: item.first.phone });
    expect(firstReceipt.payload.changes).toEqual({ name: item.first.name });
    expect(secondReceipt.payload.changes).toEqual({ phone: item.second.phone, notes: item.second.notes });
    expect(partyRecord(firstReceipt)).toMatchObject({ id: item.cloudId, version: 2, name: item.first.name, phone: item.first.phone });
    expect(partyRecord(secondReceipt)).toMatchObject({ id: item.cloudId, version: 3, name: item.second.name, phone: item.second.phone, notes: item.second.notes });
    const postArgs = { business_id: business.id, operation_id: item.firstId, command: firstReceipt.command,
      payload: firstReceipt.payload, envelope: firstReceipt.envelope };
    expect(await callRpc('sync_post_command', postArgs, signal)).toEqual(firstReceipt);
    await expect(callRpc('sync_post_command', { ...postArgs, envelope: { ...postArgs.envelope, payloadHash: 'c'.repeat(64) } }, signal))
      .rejects.toThrow(/idempotency.*collision/i);
    const final = JSON.parse(query(`select to_jsonb(p) from public.${item.table} p where p.business_id=${businessKey}
      and p.id=${sqlLiteral(item.cloudId)}::uuid`));
    expect(final).toMatchObject({ name: item.second.name, phone: item.second.phone, address: item.second.address, email: item.second.email,
      contact_person: item.second.contactPerson, city: item.second.city, notes: item.second.notes });
    expect(query(`select count(*) from public.${item.table} where business_id=${businessKey}`)).toBe('1');
    expect(await lookup(item.kind, item.id)).toEqual({ cloud_entity_id: item.cloudId });
  }

  for (const item of cases) {
    await expect(removeParty(business.id, item.kind, item.id)).rejects.toThrow(/settle/i);
    const profile = await receipt(item.secondId);
    const { archived_at: _, ...expected } = { ...profile.payload.expected, ...profile.payload.changes };
    const deniedArchive = randomUUID();
    await expect(callRpc('sync_post_command', {
      business_id: business.id, operation_id: deniedArchive, command: `${item.kind}_archive`,
      payload: { entity_id: item.cloudId, expected_version: 3, expected },
      envelope: { ...profile.envelope, operationId: deniedArchive, localCommandType: `${item.kind}.archive` },
    }, signal)).rejects.toThrow(/settle party balances/i);
    expect(await receipt(deniedArchive)).toBeNull();
    const candidate = await createOrUpdateParty(business.id, item.kind, { name: `Archive fixture ${item.kind}` });
    const archiveId = randomUUID(), restoreId = randomUUID();
    await removeParty(business.id, item.kind, candidate, archiveId);
    await restoreArchivedParty(business.id, item.kind, candidate, restoreId);
    await removeParty(business.id, item.kind, candidate, archiveId);
    now = Date.now();
    await sync();
    expect(await status(archiveId)).toMatchObject({ status: 'confirmed' });
    expect(await status(restoreId)).toMatchObject({ status: 'confirmed' });
    const archived = await receipt(archiveId), restored = await receipt(restoreId);
    const mapping = await lookup(item.kind, candidate);
    expect(archived.result).toMatchObject({ id: mapping.cloud_entity_id, version: 2, archived_at: expect.any(String) });
    expect(restored.result).toMatchObject({ id: mapping.cloud_entity_id, version: 3, archived_at: null });
    expect(await callRpc('sync_post_command', { business_id: business.id, operation_id: archiveId,
      command: archived.command, payload: archived.payload, envelope: archived.envelope }, signal)).toEqual(archived);
    expect(query(`select version from public.${item.table} where business_id=${businessKey} and id=${sqlLiteral(mapping.cloud_entity_id)}::uuid`)).toBe('3');
  }

  for (const item of cases) {
    const categoryId = await createOrUpdateCategory(business.id, { name: `Fixture ${item.kind} group`, kind: item.kind });
    const assignId = randomUUID(), clearId = randomUUID();
    await assignPartyCategory(business.id, item.kind, item.id, categoryId, assignId);
    await assignPartyCategory(business.id, item.kind, item.id, null, clearId);
    now = Date.now();
    await sync();
    expect(await status(assignId)).toMatchObject({ status: 'confirmed' });
    expect(await status(clearId)).toMatchObject({ status: 'confirmed' });
    const mapping = await lookup('category', categoryId);
    expect((await receipt(assignId)).payload.changes).toEqual({ category_id: mapping.cloud_entity_id });
    expect((await receipt(clearId)).payload.changes).toEqual({ category_id: null });
  }

  const stale = cases[0];
  const conflictId = randomUUID();
  await createOrUpdateParty(business.id, stale.kind, { ...stale.second, phone: '100199' }, stale.id, conflictId);
  query(`update public.customers set notes='Authoritative fixture edit'
    where business_id=${businessKey} and id=${sqlLiteral(stale.cloudId)}::uuid`);
  now = Date.now();
  await sync();
  expect(await status(conflictId)).toMatchObject({ status: 'requires_review' });
  expect(await receipt(conflictId)).toBeNull();
  expect(query(`select notes from public.customers where business_id=${businessKey} and id=${sqlLiteral(stale.cloudId)}::uuid`))
    .toBe('Authoritative fixture edit');
  expect(await localReport()).toEqual(baseline);
  expect(ledger()).toBe(originalLedger);
  const evidence = fs.existsSync(evidencePath) ? JSON.parse(fs.readFileSync(evidencePath, 'utf8')) : {};
  evidence.partyEdits = { customerEdits: 2, supplierEdits: 2, restartedBeforeDelivery: true,
    lostResponseRecovered: true, conflictingUpdateRejected: true, unchangedPostedBalances: true, lifecycleTransitions: 4, categoryAssignments: 4 };
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
}, 120000);

test('offline number reservations survive restart and reconcile exact invoice and purchase numbers', async () => {
  const { createDocumentNumberReservations } = require('../src/sync/documentNumberReservations');
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl,accountId);
  query(`create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
    insert into auth.users(id,email) values(${sqlLiteral(accountId)}::uuid,'sync-harness@example.invalid') on conflict do nothing;
    insert into auth.sessions(id,user_id) values(${sqlLiteral(sessionId)}::uuid,${sqlLiteral(accountId)}::uuid) on conflict do nothing;
    insert into app_private.firebase_identities(project_id,subject,user_id)
      values('tradebase-5a52c','sync-harness-${accountId}',${sqlLiteral(accountId)}::uuid) on conflict do nothing;`);
  const scope={accountId,projectUrl};
  const signal=new AbortController().signal;
  const businesses=[];
  let online=true;
  let autoReplenish=false;
  const transport=async (rpc,args,rpcSignal)=>{
    if(!online) throw new SyncFailure('network');
    try { return await callRpc(rpc,args,rpcSignal); }
    catch(error) {
      // Production maps HTTP 400 rejections to a nonretryable validation error.
      if(/Document preference revisions changed since local capture/.test(error.message)) throw new SyncFailure('validation');
      throw error;
    }
  };
  let reservations=createDocumentNumberReservations(scope,transport);
  const sync=async (now=Date.now(),maxOperations=20)=>{
    const adapter=createProductionAdapter({scope,assertCurrent(){},eligibleBusinesses:async()=>businesses,...createProductionPersistence(),request:transport});
    const delivery=Object.assign(adapter,{
      async replenishNumberReservations(eligible,reservationSignal) {
        if(!autoReplenish) return;
        for(const businessId of eligible) await reservations.replenish(businessId,reservationSignal);
      },
    });
    const worker=new SyncWorker(createOutboxStore(scope),delivery,{now:()=>now,random:()=>0,leaseId:randomUUID,maxOperations});
    await worker.run();
    return worker;
  };
  const inCloud=id=>`${sqlLiteral(id)}::uuid`;
  const status=id=>read(tx=>tx.getFirstAsync('SELECT status,attempt_count,last_error_code FROM sync_outbox WHERE operation_id=?',id));
  const claim=id=>read(tx=>tx.getFirstAsync('SELECT * FROM sync_document_number_claims WHERE operation_id=?',id));
  const seedBusiness=async name=>{
    const business=await createBusiness({name});
    const id=inCloud(business.id);
    query(`insert into public.businesses(id,name,owner_user_id) values(${id},${sqlLiteral(name)},${inCloud(accountId)});
      insert into public.business_members(business_id,user_id,role,active) values(${id},${inCloud(accountId)},'owner',true);`);
    const registered=await callRpc('register_sync_device',{p_business_id:business.id,p_registration_id:randomUUID(),p_label:'Numbered fixture'},signal);
    const approved=await callRpc('approve_sync_device_transfer',{p_business_id:business.id,p_target_device_id:registered.deviceId,
      p_expected_generation:Number(registered.generation),p_expected_frontier:Number(registered.frontier)},signal);
    await localDb.inWriteTransaction(tx=>tx.runAsync(`INSERT INTO sync_device_authority(business_id,account_id,project_url,device_id,generation,state,verified_at)
      VALUES(?,?,?,?,?,'active',?)`,business.id,accountId,projectUrl,registered.deviceId,Number(approved.generation),new Date().toISOString()));
    businesses.push(business.id);
    const unit=await read(tx=>tx.getFirstAsync('SELECT id FROM units WHERE business_id=? ORDER BY id LIMIT 1',business.id));
    const cash=await read(tx=>tx.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1',business.id));
    const customer=await createOrUpdateParty(business.id,'customer',{name:'Numbering fixture customer'});
    const supplier=await createOrUpdateParty(business.id,'supplier',{name:'Numbering fixture supplier'});
    const service=await createOrUpdateCatalogItem(business.id,{itemType:'service',name:'Reserved service',unitId:unit.id,tracksInventory:false,retailPriceMinor:100});
    const product=await createOrUpdateCatalogItem(business.id,{itemType:'product',name:'Reserved product',unitId:unit.id,tracksInventory:true,purchasePriceMinor:100,retailPriceMinor:180});
    // Fair scheduling can end a batch after the new business's first command.
    // Follow the worker's continuation signal only during fixture setup.
    const worker=await sync();
    for(let batch=1;batch<5 && worker.needsAnotherBatch();batch++) await worker.run();
    const failed=await read(tx=>tx.getAllAsync("SELECT operation_id,command_type,status,last_error_code FROM sync_outbox WHERE business_id=? AND status<>'confirmed'",business.id));
    if(failed.length) throw new Error(`Numbering seed did not synchronize: ${JSON.stringify({failed,recentWire:wire.slice(-10)})}`);
    await reservations.beginCutover(business.id);
    if(businesses.length===1) {
      await expect(reservations.replenish(business.id,signal)).rejects.toMatchObject({code:'authorization'});
      await expect(postInvoice({businessId:business.id,operationId:randomUUID(),transactionDate:'2026-12-08',customerId:customer,
        items:[{catalogItemId:service,quantityMilli:1000,unitPriceMinor:100}]})).rejects.toMatchObject({code:'DOCUMENT_NUMBER_AUTHORITY_REQUIRED'});
    }
    query(`select app_private.approve_empty_sync_document_numbering(${id});`);
    return {business,deviceId:registered.deviceId,generation:Number(approved.generation),customer,supplier,service,product,cashId:cash.id};
  };
  const main=await seedBusiness('Offline numbering fixture');
  const firstBusiness=inCloud(main.business.id);
  loseNextReservation=true;
  try { await reservations.replenish(main.business.id,signal); }
  catch(error) { expect(error).toMatchObject({code:'network'}); }
  expect(loseNextReservation).toBe(false);
  await reservations.replenish(main.business.id,signal);
  const firstBlocks=JSON.parse(query(`select jsonb_agg(jsonb_build_object('kind',document_type,'start',first_number,'end',next_unreserved,'id',request_id)
    order by document_type) from app_private.sync_document_number_reservations where business_id=${firstBusiness}`));
  expect(firstBlocks).toHaveLength(2);
  const invoiceBlock=firstBlocks.find(block=>block.kind==='invoice');
  const purchaseBlock=firstBlocks.find(block=>block.kind==='purchase');
  expect(invoiceBlock.end-invoiceBlock.start).toBeGreaterThan(52);
  const fullCapacityRequests=wire.length;
  await reservations.replenish(main.business.id,signal);
  expect(wire).toHaveLength(fullCapacityRequests);
  const number=(prefix,ordinal)=>`${prefix}-${String(ordinal).padStart(6,'0')}`;
  const invoice=(target=main,operationId=randomUUID())=>({
    businessId:target.business.id,operationId,transactionDate:'2026-12-08',customerId:target.customer,
    items:[{catalogItemId:target.service,quantityMilli:1000,unitPriceMinor:100}],
  });
  const purchase=(target=main)=>({
    businessId:target.business.id,operationId:randomUUID(),transactionDate:'2026-12-08',supplierId:target.supplier,
    items:[{catalogItemId:target.product,quantityMilli:1000,unitCostMinor:100}],
  });
  const committed=[];
  const post=async (input,kind='invoice')=>{
    const result=await (kind==='invoice'?postInvoice(input):postPurchase(input));
    committed.push({operationId:input.operationId,businessId:input.businessId,kind,id:result.id,number:result.number});
    return result;
  };

  const disconnectIndex=wire.length;
  online=false;
  const preferencesOperationId=randomUUID();
  const savedPreferences={defaultPaymentMethod:'bank',defaultTaxRateBps:125,prefixes:{invoice:'NEW',purchase:'BUY'}};
  await saveDocumentPreferences(main.business.id,savedPreferences,preferencesOperationId);
  expect(await getDocumentPreferences(main.business.id)).toMatchObject({
    defaultPaymentMethod:'bank',defaultTaxRateBps:125,sequences:expect.arrayContaining([
      expect.objectContaining({documentType:'invoice',prefix:'NEW'}),
      expect.objectContaining({documentType:'purchase',prefix:'BUY'}),
    ]),
  });
  const secondPreferencesOperationId=randomUUID();
  const secondPreferences={...savedPreferences,defaultTaxRateBps:175,defaultPaymentMethod:'card'};
  await saveDocumentPreferences(main.business.id,secondPreferences,secondPreferencesOperationId);
  for(let index=0;index<25;index++) {
    expect((await post(invoice())).number).toBe(number('INV',invoiceBlock.start+index));
  }
  const firstPurchase=purchase();
  expect((await post(firstPurchase,'purchase')).number).toBe(number('PUR',purchaseBlock.start));
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl,accountId);
  reservations=createDocumentNumberReservations(scope,transport);
  for(let index=25;index<50;index++) {
    expect((await post(invoice())).number).toBe(number('INV',invoiceBlock.start+index));
  }
  const parallel=await Promise.all([post(invoice()),post(invoice())]);
  expect(parallel.map(row=>row.number).sort()).toEqual([
    number('INV',invoiceBlock.start+50),number('INV',invoiceBlock.start+51),
  ]);
  expect((await post(purchase(),'purchase')).number).toBe(number('PUR',purchaseBlock.start+1));
  const failedInvoice=invoice();
  await localDb.inWriteTransaction(tx=>tx.execAsync(`CREATE TEMP TRIGGER fail_numbered_post BEFORE INSERT ON invoices
    WHEN NEW.operation_id=${sqlLiteral(failedInvoice.operationId)} BEGIN SELECT RAISE(ABORT,'number fixture rollback'); END;`));
  try { await expect(postInvoice(failedInvoice)).rejects.toThrow(/number fixture rollback/); }
  finally { await localDb.inWriteTransaction(tx=>tx.execAsync('DROP TRIGGER fail_numbered_post;')); }
  expect(await claim(failedInvoice.operationId)).toBeNull();
  expect(await status(failedInvoice.operationId)).toBeNull();
  const cashInput={...invoice(),customerId:null,cashAccountId:main.cashId};
  const cashSale=await post(cashInput);
  expect(cashSale.number).toBe(number('INV',invoiceBlock.start+52));
  expect(cashSale.paymentId).toBeTruthy();
  expect(await postInvoice(cashInput)).toEqual(cashSale);
  expect(await read(tx=>tx.getAllAsync('SELECT * FROM sync_document_number_claims WHERE operation_id=?',cashInput.operationId))).toHaveLength(1);
  for(let ordinal=invoiceBlock.start+53;ordinal<invoiceBlock.end;ordinal++) {
    expect((await post(invoice())).number).toBe(number('INV',ordinal));
  }
  const exhausted=invoice();
  await expect(postInvoice(exhausted)).rejects.toMatchObject({code:'DOCUMENT_NUMBER_AUTHORITY_REQUIRED'});
  expect(await claim(exhausted.operationId)).toBeNull();
  expect(await status(exhausted.operationId)).toBeNull();
  expect(wire).toHaveLength(disconnectIndex);

  online=true;
  const financialRows=()=>query(`select jsonb_build_object(
    'documents',(select count(*) from public.financial_documents where business_id=${firstBusiness}),
    'journals',(select count(*) from public.journal_entries where business_id=${firstBusiness}),
    'stock',(select count(*) from public.stock_movements where business_id=${firstBusiness}))`);
  const beforePreferences=financialRows();
  const preferencesAttemptTime=Date.now();
  loseNextPost=true;
  await sync(preferencesAttemptTime,1);
  expect(await status(preferencesOperationId)).toMatchObject({status:'retry_scheduled',attempt_count:1});
  await sync(preferencesAttemptTime+1001,1);
  expect(await status(preferencesOperationId)).toMatchObject({status:'confirmed',attempt_count:2});
  expect(financialRows()).toBe(beforePreferences);
  expect(wire.filter(call=>call.operationId===preferencesOperationId&&call.rpc==='sync_post_command')).toMatchObject([{status:'connection_lost'}]);
  const preferencesReceipt=await callRpc('sync_command_receipt',{business_id:main.business.id,operation_id:preferencesOperationId,
    device_id:main.deviceId,device_generation:main.generation},signal);
  const preferencesRPC={business_id:main.business.id,operation_id:preferencesOperationId,command:preferencesReceipt.command,
    payload:preferencesReceipt.payload,envelope:preferencesReceipt.envelope};
  expect(preferencesReceipt).toMatchObject({command:'document_preferences_update_v2',
    effects:expect.arrayContaining([{role:'settings',values:{
      invoice_prefix:'NEW',purchase_prefix:'BUY',default_tax_rate_bps:125,default_payment_method:'bank',
    }}]),
  });
  expect(await callRpc('sync_post_command',preferencesRPC,signal)).toEqual(preferencesReceipt);
  expect(await status(secondPreferencesOperationId)).toMatchObject({status:'pending'});
  await sync(preferencesAttemptTime+1001,1);
  expect(await status(secondPreferencesOperationId)).toMatchObject({status:'confirmed',attempt_count:1});
  const secondPreferencesReceipt=await callRpc('sync_command_receipt',{business_id:main.business.id,operation_id:secondPreferencesOperationId,
    device_id:main.deviceId,device_generation:main.generation},signal);
  const firstSettingRevisions=Object.fromEntries(preferencesReceipt.result.settings.map(setting=>[setting.key,{id:setting.id,version:setting.version}]));
  expect(secondPreferencesReceipt).toMatchObject({command:'document_preferences_update_v2',
    payload:{expected:preferencesReceipt.payload.updated,expected_setting_revisions:firstSettingRevisions},
    effects:expect.arrayContaining([{role:'settings',values:{
      invoice_prefix:'NEW',purchase_prefix:'BUY',default_tax_rate_bps:175,default_payment_method:'card',
    }}]),
  });
  expect(financialRows()).toBe(beforePreferences);

  const newPurchaseReservation=await callRpc('reserve_sync_document_numbers_v1',{
    business_id:main.business.id,device_id:main.deviceId,device_generation:main.generation,
    request_id:randomUUID(),document_type:'purchase',batch_size:1,
  },signal);
  expect(newPurchaseReservation).toMatchObject({documentType:'purchase',prefix:'BUY'});
  expect(Number(newPurchaseReservation.firstNumber)).toBeGreaterThanOrEqual(purchaseBlock.end);
  const preservedPurchaseReservation=await callRpc('reserve_sync_document_numbers_v1',{
    business_id:main.business.id,device_id:main.deviceId,device_generation:main.generation,
    request_id:purchaseBlock.id,document_type:'purchase',batch_size:purchaseBlock.end-purchaseBlock.start,
  },signal);
  expect(preservedPurchaseReservation).toMatchObject({
    documentType:'purchase',prefix:'PUR',firstNumber:String(purchaseBlock.start),nextUnreserved:String(purchaseBlock.end),
  });
  loseNextPost=true;
  const attemptTime=Math.max(Date.now(),preferencesAttemptTime+1001);
  const first=committed[0];
  await sync(attemptTime);
  expect(await status(first.operationId)).toMatchObject({status:'retry_scheduled',attempt_count:1});
  expect(query(`select count(*) from app_private.sync_document_number_claims where business_id=${firstBusiness} and operation_id=${inCloud(first.operationId)}`)).toBe('1');
  const autoReplenishStart=wire.length;
  autoReplenish=true;
  for(let batch=0;batch<5;batch++) await sync(attemptTime+1001);
  expect(wire.slice(autoReplenishStart).filter(call=>call.rpc==='reserve_sync_document_numbers_v1')).toMatchObject([{status:200}]);
  const failed=await read(tx=>tx.getAllAsync("SELECT operation_id,command_type,status,last_error_code FROM sync_outbox WHERE business_id=? AND status NOT IN ('confirmed','covered_by_parent')",main.business.id));
  if(failed.length) throw new Error(`Reserved postings did not reconcile: ${JSON.stringify({failed,wire:wire.slice(-14)})}`);
  expect(wire.filter(call=>call.operationId===first.operationId&&call.rpc==='sync_post_reserved_document_v1')).toMatchObject([{status:'connection_lost'}]);
  expect(wire.filter(call=>call.operationId===first.operationId&&call.rpc==='sync_command_receipt')).toHaveLength(2);
  const exact=JSON.parse(query(`select jsonb_agg(jsonb_build_object('operationId',c.operation_id,'kind',d.kind,'number',d.document_number,
    'id',d.id) order by c.operation_id) from app_private.sync_document_number_claims c join public.financial_documents d
      on d.business_id=c.business_id and d.operation_id=c.document_operation_id where c.business_id=${firstBusiness}`));
  expect(exact).toHaveLength(committed.length);
  const cloudDocs=new Map(exact.map(item=>[item.operationId,item]));
  const mappings=await read(tx=>tx.getAllAsync("SELECT operation_id,cloud_entity_id FROM sync_entity_mappings WHERE business_id=? AND entity_type IN ('invoice','purchase')",main.business.id));
  const mappedDocs=new Map(mappings.map(row=>[row.operation_id,row.cloud_entity_id]));
  for(const item of committed) {
    expect(cloudDocs.get(item.operationId)).toEqual({operationId:item.operationId,kind:item.kind,number:item.number,id:mappedDocs.get(item.operationId)});
  }

  const next=invoice();
  const renewed=await post(next);
  expect(renewed.number).toMatch(/^NEW-[0-9]+$/);
  await sync();
  expect(await status(next.operationId)).toMatchObject({status:'confirmed'});
  const renewedReceipt=await callRpc('sync_command_receipt',{business_id:main.business.id,operation_id:next.operationId,
    device_id:main.deviceId,device_generation:main.generation},signal);
  const replayArgs={business_id:main.business.id,operation_id:next.operationId,command:renewedReceipt.command,
    payload:renewedReceipt.payload,envelope:renewedReceipt.envelope,reservation_id:renewedReceipt.numberClaim.reservationId,
    number_value:renewedReceipt.numberClaim.numberValue};
  expect(renewedReceipt.numberClaim).toMatchObject({schemaVersion:1,documentType:'invoice',documentNumber:renewed.number});
  const countJournals=()=>query(`select count(*) from public.journal_entries where business_id=${firstBusiness}`);
  const journalsBefore=countJournals();
  expect(await callRpc('sync_post_reserved_document_v1',replayArgs,signal)).toEqual(renewedReceipt);
  expect(countJournals()).toBe(journalsBefore);
  const duplicate=invoice();
  await expect(callRpc('sync_post_reserved_document_v1',{...replayArgs,operation_id:duplicate.operationId,
    envelope:{...replayArgs.envelope,operationId:duplicate.operationId}},signal)).rejects.toThrow(/duplicate|claimed|reservation/i);
  expect(countJournals()).toBe(journalsBefore);

  const other=await seedBusiness('Independent numbering fixture');
  await reservations.replenish(other.business.id,signal);
  const separate=await post(invoice(other));
  expect(separate.number).toBe(number('INV',invoiceBlock.start));
  await sync();
  expect(await status(committed.at(-1).operationId)).toMatchObject({status:'confirmed'});

  const otherCloud=inCloud(other.business.id);
  const samePreferences={defaultPaymentMethod:'cash',defaultTaxRateBps:0,prefixes:{invoice:'INV',purchase:'PUR'}};
  const baselinePreferencesOperationId=randomUUID();
  await saveDocumentPreferences(other.business.id,samePreferences,baselinePreferencesOperationId);
  await sync();
  expect(await status(baselinePreferencesOperationId)).toMatchObject({status:'confirmed'});
  const stalePreferencesOperationId=randomUUID();
  online=false;
  await saveDocumentPreferences(other.business.id,{...samePreferences,defaultTaxRateBps:125},stalePreferencesOperationId);
  const revisions=()=>JSON.parse(query(`select app_private.sync_document_preference_revisions(${otherCloud})::text`));
  const profile=()=>JSON.parse(query(`select app_private.sync_document_preferences_snapshot(${otherCloud})::text`));
  const beforeABA=profile();
  const beforeABARevisions=revisions();
  const updateRemotely=async (expected,updated)=>{
    const operationId=randomUUID();
    const envelope={schemaVersion:1,accountId,businessId:other.business.id,operationId,localCommandType:'business_preferences.update',
      payloadHash:'d'.repeat(64),deviceId:other.deviceId,deviceGeneration:other.generation,bindings:[]};
    return callRpc('sync_post_command',{business_id:other.business.id,operation_id:operationId,command:'document_preferences_update_v2',
      payload:{expected,updated,expected_setting_revisions:revisions()},envelope},signal);
  };
  const intervening={...beforeABA,default_tax_rate_bps:50};
  await updateRemotely(beforeABA,intervening);
  await updateRemotely(intervening,beforeABA);
  expect(profile()).toEqual(beforeABA);
  const afterABARevisions=revisions();
  expect(afterABARevisions.default_tax_rate_bps).toEqual({...beforeABARevisions.default_tax_rate_bps,version:beforeABARevisions.default_tax_rate_bps.version+2});
  const afterABAFrontier=query(`select latest_revision from app_private.business_sync_state where business_id=${otherCloud}`);
  online=true;
  await sync();
  expect(await status(stalePreferencesOperationId)).toMatchObject({status:'requires_review',last_error_code:'validation'});
  expect(wire.filter(call=>call.operationId===stalePreferencesOperationId&&call.rpc==='sync_post_command'))
    .toMatchObject([{status:400,error:expect.stringContaining('Document preference revisions changed since local capture')}]);
  expect(await callRpc('sync_command_receipt',{business_id:other.business.id,operation_id:stalePreferencesOperationId,
    device_id:other.deviceId,device_generation:other.generation},signal)).toBeNull();
  expect(await getDocumentPreferences(other.business.id)).toMatchObject({defaultTaxRateBps:125});
  expect(revisions()).toEqual(afterABARevisions);
  expect(profile()).toEqual(beforeABA);
  expect(query(`select latest_revision from app_private.business_sync_state where business_id=${otherCloud}`)).toBe(afterABAFrontier);

  const tampered=invoice();
  const exactLocal=await post(tampered);
  tamperNumberOperationId=tampered.operationId;
  await sync();
  expect(await status(tampered.operationId)).toMatchObject({status:'requires_review',last_error_code:'integrity'});
  expect(await read(tx=>tx.getFirstAsync('SELECT invoice_number FROM invoices WHERE operation_id=?',tampered.operationId))).toEqual({invoice_number:exactLocal.number});
  expect(query(`select document_number from public.financial_documents where business_id=${firstBusiness}
    and operation_id=${inCloud(tampered.operationId)}`)).toBe(exactLocal.number);

  const replacement=await callRpc('register_sync_device',{p_business_id:main.business.id,p_registration_id:randomUUID(),p_label:'Replacement numbering fixture'},signal);
  const advanced=await callRpc('approve_sync_device_transfer',{p_business_id:main.business.id,p_target_device_id:replacement.deviceId,
    p_expected_generation:Number(replacement.generation),p_expected_frontier:Number(replacement.frontier),
    p_lost_confirmation:`CONFIRM LOST DEVICE ${main.deviceId} GENERATION ${main.generation}`},signal);
  expect(Number(advanced.generation)).toBe(main.generation+1);
  await expect(callRpc('sync_post_reserved_document_v1',replayArgs,signal)).rejects.toThrow(/device|generation/i);
  await localDb.inWriteTransaction(tx=>tx.runAsync('UPDATE sync_device_authority SET device_id=?,generation=? WHERE business_id=?',replacement.deviceId,Number(advanced.generation),main.business.id));
  await expect(postInvoice(invoice())).rejects.toMatchObject({code:'DOCUMENT_NUMBER_AUTHORITY_REQUIRED'});

  const evidence=fs.existsSync(evidencePath)?JSON.parse(fs.readFileSync(evidencePath,'utf8')):{};
  evidence.authoritativeNumbers={offlineInvoices:invoiceBlock.end-invoiceBlock.start,offlinePurchases:2,cashSales:1,
    offlineSequentialInvoices:50,concurrentWriters:2,restartBeforeDelivery:true,exactMappedNumbers:exact.length,
    lostReservationResponseRecovered:true,lostPostingResponseRecovered:true,exactReplay:true,rejectedDuplicateClaim:true,
    rolledBackPosting:true,rejectedTamperedReceipt:true,offlineExhaustion:true,automaticReplenishment:true,
    prefixRollover:true,independentBusiness:true,staleDeviceRejected:true};
  evidence.documentPreferences={invoicePrefix:'NEW',purchasePrefix:'BUY',frozenInvoicePrefix:'INV',frozenPurchasePrefix:'PUR',
    defaultTaxRateBps:175,defaultPaymentMethod:'card',lostResponseRecovered:true,exactReplay:true,financialRowsUnchanged:true,
    sequentialOfflineRevisions:true,rejectedABA:true,rejectedABALeftCloudUnchanged:true};
  fs.writeFileSync(evidencePath,JSON.stringify(evidence,null,2));
}, 240000);

test('warehouse edits and lifecycle preserve stock, mapped identities and sealed receipts', async () => {
  const { updateWarehouse, setDefaultWarehouse, archiveWarehouse, restoreWarehouse } = require('../src/services/warehouseService');
  const { updateBusiness } = require('../src/services/businessService');
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl, accountId);
  const business = await createBusiness({ name: 'Loopback warehouse lifecycle' });
  const base = { businessId: business.id, transactionDate: '2026-12-08' };
  const cloudBusiness = sqlLiteral(business.id) + '::uuid';
  const actor = sqlLiteral(accountId) + '::uuid';
  query(`create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
    insert into auth.users(id,email) values(${actor},'sync-harness@example.invalid') on conflict do nothing;
    insert into auth.sessions(id,user_id) values(${sqlLiteral(sessionId)}::uuid,${actor}) on conflict do nothing;
    insert into app_private.firebase_identities(project_id,subject,user_id)
      values('tradebase-5a52c','sync-harness-${accountId}',${actor}) on conflict do nothing;
    insert into public.businesses(id,name,owner_user_id) values(${cloudBusiness},'Loopback warehouse lifecycle',${actor});
    insert into public.business_members(business_id,user_id,role,active) values(${cloudBusiness},${actor},'owner',true);`);
  const signal = new AbortController().signal;
  const device = await callRpc('register_sync_device', {
    p_business_id: business.id, p_registration_id: randomUUID(), p_label: 'Warehouse lifecycle fixture',
  }, signal);
  await callRpc('approve_sync_device_transfer', {
    p_business_id: business.id, p_target_device_id: device.deviceId, p_expected_generation: Number(device.generation),
    p_expected_frontier: Number(device.frontier),
  }, signal);
  await localDb.inWriteTransaction(tx => tx.runAsync(`INSERT INTO sync_device_authority
    (business_id,account_id,project_url,device_id,generation,state,verified_at) VALUES(?,?,?,?,1,'active',?)`,
    business.id, accountId, projectUrl, device.deviceId, new Date().toISOString()));

  const scope = { accountId, projectUrl };
  const adapter = createProductionAdapter({
    scope, assertCurrent() {}, eligibleBusinesses: async () => [business.id], ...createProductionPersistence(),
    request: async (...args) => {
      try { return await callRpc(...args); }
      catch (error) {
        if (/(?:warehouse|business profile).*(?:changed|conflict|differs|stale)|master version conflict/i.test(error.message)) throw new SyncFailure('validation');
        throw error;
      }
    },
  });
  let now = Date.now();
  const sync = () => new SyncWorker(createOutboxStore(scope), adapter, { now: () => now, random: () => 0, leaseId: randomUUID }).run();
  const status = id => read(tx => tx.getFirstAsync(
    'SELECT status,attempt_count,last_error_code FROM sync_outbox WHERE business_id=? AND operation_id=?', business.id, id));
  const mapping = async (entityType, id) => {
    const entry = await read(tx => tx.getFirstAsync(`SELECT cloud_entity_id FROM sync_entity_mappings
      WHERE business_id=? AND entity_type=? AND local_entity_id=?`, business.id, entityType, id));
    expect(entry).toBeTruthy();
    return entry.cloud_entity_id;
  };
  const receipt = id => callRpc('sync_command_receipt', { business_id: business.id, operation_id: id,
    device_id: device.deviceId, device_generation: 1 }, signal);
  const replay = sealed => callRpc('sync_post_command', { business_id: business.id, operation_id: sealed.operationId,
    command: sealed.command, payload: sealed.payload, envelope: sealed.envelope }, signal);
  const localDefault = () => read(tx => tx.getFirstAsync(`SELECT w.id,s.value_json FROM warehouses w JOIN business_settings s
    ON s.business_id=w.business_id AND s.key='default_warehouse_id' WHERE w.business_id=? AND w.is_default=1`, business.id));
  const cloudDefault = () => JSON.parse(query(`SELECT jsonb_build_object('id',w.id,'setting',s.value_json)
    FROM public.warehouses w JOIN public.business_settings s ON s.business_id=w.business_id AND s.key='default_warehouse_id'
    WHERE w.business_id=${cloudBusiness} AND w.is_default`));
  const cloudWarehouse = id => JSON.parse(query(`SELECT to_jsonb(w) FROM public.warehouses w
    WHERE w.business_id=${cloudBusiness} AND w.id=${sqlLiteral(id)}::uuid`));

  const primary = await read(tx => tx.getFirstAsync('SELECT id FROM warehouses WHERE business_id=? AND is_default=1', business.id));
  const secondary = await createWarehouse({ ...base, operationId: randomUUID(), name: 'Reserve warehouse', address: 'Reserve lane', city: 'Lahore' });
  const unit = await read(tx => tx.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', business.id));
  const product = await createOrUpdateCatalogItem(business.id, {
    name: 'Warehouse valuation fixture', itemType: 'product', unitId: unit.id, purchasePriceMinor: 201, tracksInventory: true,
  });
  const openingId = randomUUID();
  await postOpeningBalance({ ...base, operationId: openingId, entityType: 'inventory', entityId: product, warehouseId: primary.id,
    quantityMilli: 1250, unitCostMinor: 201, amountMinor: 251, reason: 'Warehouse fixture opening count' });
  now = Date.now();
  await sync();
  expect(await status(openingId)).toMatchObject({ status: 'confirmed' });
  const primaryCloud = await mapping('warehouse', primary.id);
  const secondaryCloud = await mapping('warehouse', secondary.id);
  const productCloud = await mapping('catalog_item', product);
  const localPosition = () => read(tx => tx.getFirstAsync(`SELECT quantity_milli,inventory_value_minor FROM stock_balances
    WHERE business_id=? AND warehouse_id=? AND catalog_item_id=?`, business.id, primary.id, product));
  const cloudPosition = () => JSON.parse(query(`SELECT jsonb_build_object('quantity_milli',quantity_milli,'inventory_value_minor',inventory_value_minor)
    FROM public.stock_balances WHERE business_id=${cloudBusiness} AND warehouse_id=${sqlLiteral(primaryCloud)}::uuid
      AND catalog_item_id=${sqlLiteral(productCloud)}::uuid`));
  const ledger = () => query(`select jsonb_agg(to_jsonb(l) order by l.id) from public.journal_lines l where l.business_id=${cloudBusiness}`);
  const originalLedger = ledger();
  const openingPosition = { quantity_milli: 1250, inventory_value_minor: 251 };
  expect(await localPosition()).toEqual(openingPosition);
  expect(cloudPosition()).toEqual(openingPosition);

  const first = { ...base, operationId: randomUUID(), warehouseId: primary.id, name: 'Central warehouse', address: '', city: '' };
  const second = { ...first, operationId: randomUUID(), address: 'Central lane', city: 'Karachi' };
  const initialProfile = cloudWarehouse(primaryCloud);
  await updateWarehouse(first);
  await updateWarehouse(second);
  expect((await updateWarehouse(first)).id).toBe(primary.id);
  await expect(updateWarehouse({ ...first, name: 'Operation collision' })).rejects.toThrow(/operation/i);
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl, accountId);
  now = Date.now();
  loseNextPost = true;
  await sync();
  expect(await status(first.operationId)).toMatchObject({ status: 'retry_scheduled', attempt_count: 1 });
  now += 501;
  await sync();
  expect(await status(first.operationId)).toMatchObject({ status: 'confirmed', attempt_count: 2 });
  expect(await status(second.operationId)).toMatchObject({ status: 'confirmed' });
  expect(wire.filter(call => call.operationId === first.operationId && call.rpc === 'sync_post_command')).toHaveLength(1);
  const firstReceipt = await receipt(first.operationId);
  const firstRecord = firstReceipt.records.find(record => record.table === 'warehouses').row;
  expect(firstRecord).toMatchObject({ id: primaryCloud, name: first.name, address: '', city: '', version: initialProfile.version + 1 });
  expect(cloudWarehouse(primaryCloud)).toMatchObject({ id: primaryCloud, name: first.name, address: second.address,
    city: second.city, version: initialProfile.version + 2, is_default: true });
  expect(await replay(firstReceipt)).toEqual(firstReceipt);
  expect(cloudWarehouse(primaryCloud)).toMatchObject({ address: second.address, city: second.city });

  const switchToReserve = { ...base, operationId: randomUUID(), warehouseId: secondary.id };
  await setDefaultWarehouse(switchToReserve);
  now = Date.now();
  await sync();
  expect(await status(switchToReserve.operationId)).toMatchObject({ status: 'confirmed' });
  expect(await localDefault()).toEqual({ id: secondary.id, value_json: JSON.stringify(secondary.id) });
  expect(cloudDefault()).toEqual({ id: secondaryCloud, setting: secondaryCloud });
  await expect(archiveWarehouse({ ...base, operationId: randomUUID(), warehouseId: secondary.id })).rejects.toThrow(/default warehouse/i);
  await expect(archiveWarehouse({ ...base, operationId: randomUUID(), warehouseId: primary.id })).rejects.toThrow(/stock/i);
  for (const [id, denial] of [[primaryCloud, /clear stock/i], [secondaryCloud, /default warehouse/i]]) {
    const row = cloudWarehouse(id);
    const operationId = randomUUID();
    await expect(callRpc('sync_post_command', {
      business_id: business.id, operation_id: operationId, command: 'warehouse_archive',
      payload: { entity_id: id, expected: { name: row.name, address: row.address, city: row.city,
        is_default: row.is_default, archived: false } },
      envelope: { ...firstReceipt.envelope, operationId, localCommandType: 'warehouse.archive' },
    }, signal)).rejects.toThrow(denial);
    expect(await receipt(operationId)).toBeNull();
    expect(cloudWarehouse(id)).toEqual(row);
  }

  const switchToPrimary = { ...base, operationId: randomUUID(), warehouseId: primary.id };
  const archive = { ...base, operationId: randomUUID(), warehouseId: secondary.id };
  const restore = { ...archive, operationId: randomUUID() };
  await setDefaultWarehouse(switchToPrimary);
  await archiveWarehouse(archive);
  await restoreWarehouse(restore);
  await archiveWarehouse(archive);
  now = Date.now();
  await sync();
  for (const operation of [switchToPrimary, archive, restore]) {
    if ((await status(operation.operationId))?.status !== 'confirmed') {
      throw new Error(`Warehouse operation failed: ${JSON.stringify({ operation: operation.operationId,
        status: await status(operation.operationId), calls: wire.filter(row => row.operationId === operation.operationId) })}`);
    }
  }
  const archived = await receipt(archive.operationId);
  const restored = await receipt(restore.operationId);
  const archivedRow = archived.records.find(record => record.table === 'warehouses').row;
  expect(archivedRow).toMatchObject({ id: secondaryCloud, archived_at: expect.any(String), is_default: false });
  expect(restored.records.find(record => record.table === 'warehouses').row).toMatchObject({ id: secondaryCloud, archived_at: null });
  expect(await replay(archived)).toEqual(archived);
  expect(cloudWarehouse(secondaryCloud)).toMatchObject({ id: secondaryCloud, archived_at: null, is_default: false });
  expect(await mapping('warehouse', secondary.id)).toBe(secondaryCloud);
  expect(cloudDefault()).toEqual({ id: primaryCloud, setting: primaryCloud });
  expect(await localDefault()).toEqual({ id: primary.id, value_json: JSON.stringify(primary.id) });

  const businessFirst = { name: 'Warehouse operations', ownerName: 'Fixture proprietor', phone: '15550100',
    email: 'warehouse@example.invalid', address: 'Warehouse office', city: 'Karachi' };
  const businessSecond = { invoicePrefix: 'WH-IN', invoiceNotes: 'Warehouse invoice note', terms: 'Pay on receipt',
    defaultTaxRateBps: 175 };
  const businessFirstId = randomUUID(), businessSecondId = randomUUID();
  await updateBusiness(business.id, businessFirst, businessFirstId);
  await updateBusiness(business.id, businessSecond, businessSecondId);
  await updateBusiness(business.id, businessFirst, businessFirstId);
  await expect(updateBusiness(business.id, { ...businessFirst, name: 'Operation collision' }, businessFirstId)).rejects.toThrow(/operation/i);
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl, accountId);
  now = Date.now();
  loseNextPost = true;
  await sync();
  expect(await status(businessFirstId)).toMatchObject({ status: 'retry_scheduled', attempt_count: 1 });
  now += 501;
  await sync();
  expect(await status(businessFirstId)).toMatchObject({ status: 'confirmed', attempt_count: 2 });
  expect(await status(businessSecondId)).toMatchObject({ status: 'confirmed' });
  expect(wire.filter(call => call.operationId === businessFirstId && call.rpc === 'sync_post_command')).toHaveLength(1);
  const firstBusinessReceipt = await receipt(businessFirstId);
  const secondBusinessReceipt = await receipt(businessSecondId);
  expect(firstBusinessReceipt.payload.expected.business_profile.name).toBe(business.name);
  expect(firstBusinessReceipt.payload.updated.business_profile).toMatchObject({ name: businessFirst.name, owner_name: businessFirst.ownerName,
    phone: businessFirst.phone, email: businessFirst.email, address: businessFirst.address, city: businessFirst.city });
  expect(secondBusinessReceipt.payload.expected.business_profile).toEqual(firstBusinessReceipt.payload.updated.business_profile);
  expect(secondBusinessReceipt.payload.updated.invoice_preferences).toMatchObject({ prefix: businessSecond.invoicePrefix,
    notes: businessSecond.invoiceNotes, terms: businessSecond.terms });
  expect(await replay(firstBusinessReceipt)).toEqual(firstBusinessReceipt);
  const cloudSettings = () => JSON.parse(query(`SELECT jsonb_object_agg(key,value_json) FROM public.business_settings WHERE business_id=${cloudBusiness}`));
  const businessSettings = cloudSettings();
  expect(businessSettings).toMatchObject({ business_profile: firstBusinessReceipt.payload.updated.business_profile,
    invoice_preferences: { prefix: businessSecond.invoicePrefix, notes: businessSecond.invoiceNotes, terms: businessSecond.terms },
    default_tax_rate_bps: businessSecond.defaultTaxRateBps,
    default_warehouse_id: primaryCloud });
  expect(await read(tx => tx.getFirstAsync(`SELECT prefix FROM document_sequences WHERE business_id=? AND document_type='invoice'`, business.id)))
    .toEqual({ prefix: businessSecond.invoicePrefix });
  const staleSettingsId = randomUUID();
  await expect(callRpc('sync_post_command', {
    business_id: business.id, operation_id: staleSettingsId, command: firstBusinessReceipt.command, payload: firstBusinessReceipt.payload,
    envelope: { ...firstBusinessReceipt.envelope, operationId: staleSettingsId },
  }, signal)).rejects.toThrow(/business profile changed/i);
  expect(await receipt(staleSettingsId)).toBeNull();
  expect(cloudSettings()).toEqual(businessSettings);

  const conflict = { ...second, operationId: randomUUID(), address: 'Locally queued warehouse change' };
  await updateWarehouse(conflict);
  query(`update public.warehouses set address='Authoritative warehouse change'
    where business_id=${cloudBusiness} and id=${sqlLiteral(primaryCloud)}::uuid`);
  now = Date.now();
  await sync();
  expect(await status(conflict.operationId)).toMatchObject({ status: 'requires_review' });
  expect(await receipt(conflict.operationId)).toBeNull();
  expect(cloudWarehouse(primaryCloud)).toMatchObject({ address: 'Authoritative warehouse change' });
  expect(await localPosition()).toEqual(openingPosition);
  expect(cloudPosition()).toEqual(openingPosition);
  expect(ledger()).toBe(originalLedger);
  const evidence = fs.existsSync(evidencePath) ? JSON.parse(fs.readFileSync(evidencePath, 'utf8')) : {};
  evidence.warehouseLifecycle = { edits: 2, defaultChanges: 2, archives: 1, restores: 1,
    lostResponseRecovered: true, conflictRejected: true, originalArchiveReplay: true, inventoryAndLedgerUnchanged: true,
    stockedAndDefaultArchiveRejected: true };
  evidence.businessSettings = { updates: 2, offlineRestart: true, lostResponseRecovered: true, exactReplay: true,
    authoritativeConflictRejected: true, invoicePreferencesAndTaxVerified: true, inventoryAndLedgerUnchanged: true };
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
}, 120000);

test('catalog and category lifecycle preserve mapped identities and historical financial effects', async () => {
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl, accountId);
  const business = await createBusiness({ name: 'Loopback catalog lifecycle' });
  const cloudBusiness = sqlLiteral(business.id) + '::uuid';
  const actor = sqlLiteral(accountId) + '::uuid';
  const base = { businessId: business.id, transactionDate: '2026-12-08' };
  query(`create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
    insert into auth.users(id,email) values(${actor},'sync-harness@example.invalid') on conflict do nothing;
    insert into auth.sessions(id,user_id) values(${sqlLiteral(sessionId)}::uuid,${actor}) on conflict do nothing;
    insert into app_private.firebase_identities(project_id,subject,user_id)
      values('tradebase-5a52c','sync-harness-${accountId}',${actor}) on conflict do nothing;
    insert into public.businesses(id,name,owner_user_id) values(${cloudBusiness},'Loopback catalog lifecycle',${actor});
    insert into public.business_members(business_id,user_id,role,active) values(${cloudBusiness},${actor},'owner',true);`);
  const signal = new AbortController().signal;
  const registered = await callRpc('register_sync_device', { p_business_id: business.id, p_registration_id: randomUUID(), p_label: 'Catalog lifecycle fixture' }, signal);
  await callRpc('approve_sync_device_transfer', { p_business_id: business.id, p_target_device_id: registered.deviceId,
    p_expected_generation: Number(registered.generation), p_expected_frontier: Number(registered.frontier) }, signal);
  await localDb.inWriteTransaction(tx => tx.runAsync(`INSERT INTO sync_device_authority
    (business_id,account_id,project_url,device_id,generation,state,verified_at) VALUES(?,?,?,?,1,'active',?)`,
  business.id, accountId, projectUrl, registered.deviceId, new Date().toISOString()));

  const scope = { accountId, projectUrl };
  const adapter = createProductionAdapter({
    scope, assertCurrent() {}, eligibleBusinesses: async () => [business.id], ...createProductionPersistence(), request: callRpc,
  });
  let now = Date.now();
  const sync = () => new SyncWorker(createOutboxStore(scope), adapter, { now: () => now, random: () => 0, leaseId: randomUUID }).run();
  const state = id => read(tx => tx.getFirstAsync('SELECT status,attempt_count,last_error_code FROM sync_outbox WHERE business_id=? AND operation_id=?', business.id, id));
  const mapping = (type, id) => read(tx => tx.getFirstAsync(`SELECT cloud_entity_id FROM sync_entity_mappings
    WHERE business_id=? AND entity_type=? AND local_entity_id=?`, business.id, type, id));
  const receipt = id => callRpc('sync_command_receipt', { business_id: business.id, operation_id: id,
    device_id: registered.deviceId, device_generation: 1 }, signal);
  const replay = sealed => callRpc('sync_post_command', { business_id: business.id, operation_id: sealed.operationId,
    command: sealed.command, payload: sealed.payload, envelope: sealed.envelope }, signal);
  const history = () => query(`select jsonb_build_object(
    'journals',(select jsonb_agg(to_jsonb(j) order by id) from public.journal_lines j where j.business_id=${cloudBusiness}),
    'items',(select jsonb_agg(to_jsonb(i) order by id) from public.financial_document_items i where i.business_id=${cloudBusiness}),
    'movements',(select jsonb_agg(to_jsonb(m) order by id) from public.stock_movements m where m.business_id=${cloudBusiness}),
    'positions',(select jsonb_agg(to_jsonb(s) order by catalog_item_id,warehouse_id) from public.stock_balances s where s.business_id=${cloudBusiness}))`);
  const localReport = () => getFinancialReport(business.id, '2026-12-01', '2026-12-31');
  const unit = await read(tx => tx.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', business.id));
  const warehouse = await read(tx => tx.getFirstAsync('SELECT id FROM warehouses WHERE business_id=? AND is_default=1', business.id));
  const customer = await createOrUpdateParty(business.id, 'customer', { name: 'Catalog history customer' });
  const category = await createOrUpdateCategory(business.id, { name: 'Consulting', kind: 'service' });
  const service = await createOrUpdateCatalogItem(business.id, { itemType: 'service', name: 'Consultation', sku: 'LFC-S',
    unitId: unit.id, categoryId: category, retailPriceMinor: 875, tracksInventory: false });
  const product = await createOrUpdateCatalogItem(business.id, { itemType: 'product', name: 'Fixture product', sku: 'LFC-P',
    unitId: unit.id, purchasePriceMinor: 200, retailPriceMinor: 410, tracksInventory: true });
  await postOpeningBalance({ ...base, operationId: randomUUID(), entityType: 'inventory', entityId: product, warehouseId: warehouse.id,
    quantityMilli: 1500, unitCostMinor: 200, amountMinor: 300, reason: 'Catalog fixture opening' });
  await expect(archiveCatalogItem(business.id, product)).rejects.toThrow(/stock/i);
  await expect(archiveCategory(business.id, category)).rejects.toThrow(/reassign/i);
  await postInvoice({ ...base, operationId: randomUUID(), customerId: customer,
    items: [{ catalogItemId: service, quantityMilli: 1000, unitPriceMinor: 875 }, { catalogItemId: product, quantityMilli: 1500, unitPriceMinor: 410 }] });

  now = Date.now();
  await sync();
  const beforeCloud = history();
  const beforeLocal = await localReport();
  const { cloud_entity_id: cloudProduct } = await mapping('catalog_item', product);
  const { cloud_entity_id: cloudService } = await mapping('catalog_item', service);
  const { cloud_entity_id: cloudCategory } = await mapping('category', category);
  const historicalLines = JSON.parse(beforeCloud).items;
  expect(historicalLines).toEqual(expect.arrayContaining([
    expect.objectContaining({ catalog_item_id: cloudProduct, unit_price_minor: 410, cost_minor: 300 }),
    expect.objectContaining({ catalog_item_id: cloudService, unit_price_minor: 875, cost_minor: 0 }),
  ]));

  const productArchive = randomUUID(), serviceArchive = randomUUID(), categoryArchive = randomUUID();
  const categoryRestore = randomUUID(), serviceRestore = randomUUID(), productRestore = randomUUID();
  await archiveCatalogItem(business.id, product, productArchive);
  await archiveCatalogItem(business.id, service, serviceArchive);
  await archiveCategory(business.id, category, categoryArchive);
  await restoreCategory(business.id, category, categoryRestore);
  await restoreCatalogItem(business.id, service, serviceRestore);
  await restoreCatalogItem(business.id, product, productRestore);
  await localDb.detachAccountDatabase();
  await localDb.openAccountDatabase(projectUrl, accountId);
  now = Date.now();
  loseNextPost = true;
  await sync();
  expect(await state(productArchive)).toMatchObject({ status: 'retry_scheduled', attempt_count: 1 });
  now += 501;
  await sync();
  expect(wire.filter(call => call.operationId === productArchive && call.rpc === 'sync_post_command')).toHaveLength(1);
  for (const [archiveId, restoreId, cloudId] of [
    [productArchive, productRestore, cloudProduct],
    [serviceArchive, serviceRestore, cloudService],
    [categoryArchive, categoryRestore, cloudCategory],
  ]) {
    for (const operationId of [archiveId, restoreId]) {
      const status = await state(operationId);
      if (status?.status !== 'confirmed') throw new Error(`Catalog lifecycle did not confirm: ${JSON.stringify({
        operationId, status, calls: wire.filter(call => call.operationId === operationId),
      })}`);
    }
    const archived = await receipt(archiveId);
    const restored = await receipt(restoreId);
    expect(archived.result).toMatchObject({ id: cloudId, archived_at: expect.any(String) });
    expect(restored.result).toMatchObject({ id: cloudId, archived_at: null });
    expect(await replay(archived)).toEqual(archived);
  }
  expect(query(`select count(*) from public.catalog_items where business_id=${cloudBusiness} and archived_at is null`)).toBe('2');
  expect(query(`select count(*) from public.categories where business_id=${cloudBusiness} and id=${sqlLiteral(cloudCategory)}::uuid and archived_at is null`)).toBe('1');
  expect(history()).toBe(beforeCloud);
  expect(await localReport()).toEqual(beforeLocal);
  const evidence = fs.existsSync(evidencePath) ? JSON.parse(fs.readFileSync(evidencePath, 'utf8')) : {};
  evidence.catalogLifecycle = { lifecycleTransitions: 6, mappedProduct: true, mappedService: true, mappedCategory: true,
    restartBeforeDelivery: true, lostResponseRecovered: true, immutableArchiveReplay: true, financialHistoryUnchanged: true };
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
}, 120000);
