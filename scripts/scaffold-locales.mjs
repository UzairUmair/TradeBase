// One-off scaffolder: creates empty namespace files and the i18n index.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', 'src', 'localization');
const namespaces = [
  'common', 'nav', 'onboarding', 'dashboard', 'sales', 'pos', 'quotations', 'customers', 'products',
  'inventory', 'purchases', 'suppliers', 'payments', 'expenses', 'returns', 'accounts', 'reports',
  'notifications', 'backup', 'importExport', 'settings', 'security', 'activity', 'search', 'showcase',
];

for (const lang of ['en', 'ur']) {
  fs.mkdirSync(path.join(root, lang), { recursive: true });
  for (const ns of namespaces) {
    const file = path.join(root, lang, ns + '.ts');
    if (!fs.existsSync(file)) fs.writeFileSync(file, 'export default {};\n');
  }
  const lines = namespaces.map((ns) => 'import ' + ns + " from './" + ns + "';");
  lines.push('', 'export default { ' + namespaces.join(', ') + ' };', '');
  fs.writeFileSync(path.join(root, lang, 'index.ts'), lines.join('\n'));
}
console.log('namespaces:', namespaces.length);
