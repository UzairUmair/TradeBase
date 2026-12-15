import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
try { process.loadEnvFile('.env.local'); } catch { /* CI can provide public config. */ }
const output = process.env.FIREBASE_DEPLOYMENT_BUNDLE;
if (!output) throw new Error('Provide a private deployment bundle output path.');
if (process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID !== 'tradebase-5a52c' || !process.env.EXPO_PUBLIC_FIREBASE_API_KEY) throw new Error('Expected Firebase configuration is missing.');
const bridge = await readFile('api/supabase/functions/firebase-session/bridge.ts', 'utf8');
const index = (await readFile('api/supabase/functions/firebase-session/index.ts', 'utf8')).replace(/^import .*\r?\n/, '');
const migration = await readFile('api/supabase/migrations/202612070013_firebase_identity_bridge.sql', 'utf8');
const revocationMigration = await readFile('api/supabase/migrations/202612070014_firebase_session_revocation.sql', 'utf8');
await writeFile(resolve(output), JSON.stringify({
  projectRef: 'rkwkthhdjbxkmypsvbic', functionName: 'firebase-session',
  source: bridge + '\n' + index, migration, revocationMigration,
  secrets: [
    { name: 'FIREBASE_WEB_API_KEY', value: process.env.EXPO_PUBLIC_FIREBASE_API_KEY },
    { name: 'AUTH_ALLOWED_ORIGINS', value: process.env.FIREBASE_ALLOWED_ORIGINS ?? 'http://127.0.0.1:8083,http://localhost:8083,http://127.0.0.1:8081,http://localhost:8081' },
  ],
}), { mode: 0o600 });
console.log('Prepared Firebase deployment bundle; no administrative credentials included.');
