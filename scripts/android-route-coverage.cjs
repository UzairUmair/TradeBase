const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');

const root = path.resolve(path.dirname(process.argv[1]), '..');
const output = path.join(root, 'docs/ANDROID_ROUTE_COVERAGE.md');
const files = execFileSync('git', ['ls-files', '-z', '--', 'app', 'src'], { cwd: root, encoding: 'utf8' })
  .split('\0').filter(f => /\.[jt]sx?$/.test(f)).sort();
const tracked = new Set(files);
const routes = files.filter(f => f.startsWith('app/'));
const sources = new Map();
/** @type {Record<string, string[]>} */
const groups = { Layout: [], Redirect: [], Screen: [] };
/** @param {string} file @param {string} [label] @param {number} [line] */
const link = (file, label = file, line) => `[${label.replace(/([\[\]])/g, '\\$1')}](../${file.replaceAll('(', '%28').replaceAll(')', '%29')}${line ? `#L${line}` : ''})`;
/** @param {Iterable<string>} values */
const list = values => [...values].join(', ') || '—';

/** @param {string} file @param {string} spec */
function resolve(file, spec) {
  const base = spec.startsWith('@/') ? `src/${spec.slice(2)}` : path.posix.join(path.posix.dirname(file), spec);
  return ['.tsx', '.ts', '.jsx', '.js', '/index.tsx', '/index.ts'].map(ext => base + ext).find(f => tracked.has(f));
}

/** @param {string} file */
function inspect(file) {
  if (sources.has(file)) return sources.get(file);
  const tree = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
  if ('parseDiagnostics' in tree && Array.isArray(tree.parseDiagnostics) && tree.parseDiagnostics.length) throw Error(`Cannot parse ${file}`);
  const imports = new Map(), refs = new Set(), targets = new Set(), tags = new Set();
  const actions = new Map(), overlays = new Map();
  /** @param {string} name @param {string | undefined} src */
  function reference(name, src) {
    if (src) refs.add(link(src, name));
  }
  for (const stmt of tree.statements) {
    if (!(ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) || !stmt.moduleSpecifier || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const src = resolve(file, stmt.moduleSpecifier.text);
    if (!src) continue;
    if (ts.isImportDeclaration(stmt)) {
      const clause = stmt.importClause;
      if (clause?.name) imports.set(clause.name.text, src);
      for (const item of clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : []) imports.set(item.name.text, src);
    } else if (ts.isExportDeclaration(stmt)) {
      for (const item of stmt.exportClause && ts.isNamedExports(stmt.exportClause) ? stmt.exportClause.elements : []) {
        if (item.name.text === 'default') reference(item.propertyName?.text ?? path.posix.basename(src, path.posix.extname(src)), src);
      }
    }
  }
  /** @param {ts.Node} node */
  function visit(node) {
    /** @param {Map<string,string>} map @param {string} key */
    function record(map, key) {
      if (!map.has(key)) map.set(key, link(file, key, tree.getLineAndCharacterOfPosition(node.getStart()).line + 1));
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText();
      tags.add(tag);
      reference(tag, imports.get(tag.split('.')[0]));
      const attrs = node.attributes.properties.filter(ts.isJsxAttribute);
      if (tag === 'Redirect') {
        const href = attrs.find(a => a.name.getText() === 'href')?.initializer;
        targets.add(href && ts.isStringLiteral(href) ? `\`${href.text}\`` : 'dynamic');
      }
      if (/Modal|Sheet|Dialog|Popover|Overlay|Drawer|Picker|Menu/.test(tag)) record(overlays, tag);
      for (const attr of attrs) {
        const key = attr.name.getText();
        if (!/^on(Press|LongPress|Submit|Save|Delete|Confirm|Share|Export|Add|Edit|Select)/.test(key)) continue;
        const expr = attr.initializer && ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : undefined;
        const handler = expr && ts.isIdentifier(expr) ? expr.text : key;
        record(actions, `${tag}.${handler}`);
      }
    }
    if (ts.isCallExpression(node)) {
      const call = node.expression.getText();
      if (/^router\.(push|replace|navigate|back|dismiss)$/.test(call)) record(actions, call);
      if (call === 'Alert.alert') record(overlays, call);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  const result = { refs, targets, tags, actions, overlays };
  sources.set(file, result);
  return result;
}

for (const file of routes) {
  const { refs, targets, tags } = inspect(file);
  const kind = /\/_layout\./.test(file) ? 'Layout' : targets.size && [...tags].every(t => ['Redirect', 'LoadingState'].includes(t)) ? 'Redirect' : 'Screen';
  groups[kind].push(`| ${link(file)} | ${list(refs)} | ${list(targets)} |`);
}
for (const file of files) {
  if (file.startsWith('src/') && file.endsWith('tsx') && !/(__tests__|\.(test|spec)\.)/.test(file)) inspect(file);
}
const candidates = [];
for (const file of [...sources.keys()].sort()) {
  const { actions, overlays } = sources.get(file);
  if (actions.size || overlays.size) candidates.push(`| ${link(file)} | ${list(actions.values())} | ${list(overlays.values())} |`);
}
const markdown = `# Android route inventory

Source only: ${routes.length} tracked app modules, not distinct screens or installed Android results. Build 15 history smoke evidence does not establish route acceptance.

From the repository root with dependencies installed, run \`node scripts/android-route-coverage.cjs\` to regenerate or append \`--check\` to detect drift. Reads working copies of Git-indexed files; add new paths to the index before regenerating. Record device evidence separately.

Follow a module to inspect guards, parameters and modes, then look up its linked implementation in the candidate index below. Group names and dynamic segments are preserved as filenames, not resolved URLs. Layouts use the _layout filename. Redirect modules contain only Redirect or loading JSX; screens may also redirect conditionally. Targets are literal Redirect hrefs, not imperative navigation. Implementation links follow direct JSX imports and default re-exports only; barrels and nested components may need further inspection.

${Object.entries(groups).map(([kind, rows]) => `## ${kind}s (${rows.length})\n\n| Module | Direct sources | Redirect targets |\n| --- | --- | --- |\n${rows.join('\n')}`).join('\n\n')}

## Action and overlay candidates (${candidates.length} files)

Links point to the first occurrence per file and label. Actions show JSX tag plus named handler (otherwise callback prop) for press, submit, save, delete, confirm, share, export, add, edit and select families, plus common router calls. Overlays use component name hints and Alert.alert. Includes shared and potentially unused non-test src TSX, not just route dependencies. Aliases, spreads and indirect calls can be missed. Check visibility, cancellation, back behavior and confirmation with synthetic data before recording any result.

| Source | Actions | Overlays |
| --- | --- | --- |
${candidates.join('\n')}
`;
if (process.argv.includes('--check')) {
  if (fs.readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== markdown) throw Error('Stale Android inventory');
} else {
  fs.writeFileSync(output, markdown);
}
console.log(routes.length, Object.entries(groups).map(([k, v]) => `${k}: ${v.length}`).join(', '), 'candidate files:', candidates.length);
