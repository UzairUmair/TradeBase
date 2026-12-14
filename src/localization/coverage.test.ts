import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import en from './en';
import ur from './ur';

function leaves(tree: object, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix + key;
    if (value && typeof value === 'object') return leaves(value, `${path}.`);
    if (typeof value !== 'string' || !value.trim()) throw new Error(`Empty translation: ${path}`);
    return [path];
  });
}

function* screens(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) yield* screens(file);
    else if (file.endsWith('.tsx') && !file.endsWith('.test.tsx')) yield file;
  }
}

function literals(node: ts.Expression): string[] {
  if (ts.isConditionalExpression(node)) return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  return ts.isStringLiteralLike(node) ? [node.text] : [];
}

function screenKeys(file: string) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const keys = new Set<string>();
  function visit(node: ts.Node, bindings: Map<string, string>) {
    if (ts.isBlock(node)) bindings = new Map(bindings);
    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer && ts.isCallExpression(node.initializer) && node.initializer.expression.getText(source) === 'useTranslation') {
      const [ns, options] = node.initializer.arguments;
      const prefix = options?.getText(source).match(/keyPrefix:\s*['"]([^'"]+)['"]/)?.[1];
      for (const element of node.name.elements) {
        if ((element.propertyName ?? element.name).getText(source) === 't') {
          bindings.set(element.name.getText(source), `${ns ? literals(ns)[0] : 'common'}.${prefix ? `${prefix}.` : ''}`);
        }
      }
    }
    if (ts.isCallExpression(node) && node.arguments.length) {
      const name = node.expression.getText(source);
      const prefix = bindings.get(name) ?? (name === 'i18n.t' ? 'common.' : undefined);
      if (prefix) for (const key of literals(node.arguments[0])) keys.add(key.includes(':') ? key.replace(':', '.') : prefix + key);
    }
    ts.forEachChild(node, child => visit(child, bindings));
  }
  visit(source, new Map());
  return keys;
}

test('English and Urdu cover each other and literal screen translations without fallback', () => {
  const english = new Set(leaves(en));
  const urdu = new Set(leaves(ur));
  const required = new Set([...english, ...urdu]);
  for (const root of ['app', 'src']) {
    for (const file of screens(join(__dirname, '../..', root))) {
      for (const key of screenKeys(file)) {
        if (english.has(`${key}_one`) && english.has(`${key}_other`)) continue;
        required.add(key);
      }
    }
  }
  expect({ en: [...required].filter(key => !english.has(key)), ur: [...required].filter(key => !urdu.has(key)) }).toEqual({ en: [], ur: [] });
});
