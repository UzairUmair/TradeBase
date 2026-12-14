/* global __dirname */
// Opt in: node scripts/terms-roundtrip.cjs <absolute PostgreSQL 17 bin directory>
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const bin = process.argv[2];
if (!bin || !path.isAbsolute(bin)) throw Error('Supply PostgreSQL bin directory');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'terms-pg-'));
const data = path.join(dir,'data');
const port = String(require('node:crypto').randomInt(49152,65535));
const env = {...process.env, PGPASSWORD:require('node:crypto').randomUUID(), TERMS_BIN:bin, TERMS_PORT:port};
for (const k of Object.keys(env)) if (/^PG/i.test(k) && k !== 'PGPASSWORD') delete env[k];
function run(tool,args,quiet=false) {
  const r=spawnSync(tool==='node'?process.execPath:path.join(bin,tool),args,{env,cwd:path.join(__dirname,'..'),stdio:quiet?['ignore','ignore','pipe']:'inherit',encoding:'utf8'});
  if(r.status!==0) throw r.error || Error(`${tool}: ${r.stderr||r.status}`);
}
const password=path.join(dir,'password');
fs.writeFileSync(password,env.PGPASSWORD,{mode:0o600});
let started=false;
try {
  run('initdb',['-D',data,'-U','postgres','-A','scram-sha-256','--pwfile',password,'-E','UTF8','--locale=C'],true);
  fs.unlinkSync(password);
  run('pg_ctl',['-D',data,'-l',path.join(dir,'pg.log'),'-o',`-h 127.0.0.1 -p ${port} -F`,'-w','start']);
  started=true;
  run('createdb',['-h','127.0.0.1','-p',port,'-U','postgres','tradebase_test_terms']);
  const migrations=fs.readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')&&f<'202612100043').sort();
  if(!migrations.at(-1).startsWith('202612090042')) throw Error('Expected pre-pilot migrations');
  run('psql',['-Xwq','-h','127.0.0.1','-p',port,'-U','postgres','-d','tradebase_test_terms','-v','ON_ERROR_STOP=1',
    ...['supabase/tests/bootstrap-native.sql',...migrations.map(f=>'supabase/migrations/'+f),'cloud/neon/financial-terms.sql'].flatMap(f=>['-f',f])],true);
  run('node',['node_modules/jest/bin/jest.js','--runInBand','--runTestsByPath','scripts/terms-roundtrip.jest.cjs','--testRegex','scripts/terms-roundtrip\\.jest\\.cjs$','--config','package.json']);
} finally {
  if(started) run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
  fs.rmSync(dir,{recursive:true,force:true});
}
