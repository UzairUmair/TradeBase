// Run with node --test scripts/check-web-headers.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const headers = require('../web-headers.cjs');

test('Firebase sign-in permits the SDK popup and financial documents stay isolated', () => {
  for (const path of ['/', '/sign-in', '/sign-in/', '/register', '/verify', '/forgot-password']) {
    assert.equal(headers(path, true)['Cross-Origin-Opener-Policy'], 'same-origin-allow-popups');
    assert.equal(headers(path, true)['Cross-Origin-Embedder-Policy'], 'unsafe-none');
  }
  for (const path of ['/businesses', '/business-create', '/account/profile', '/invoices', '/_expo/sqlite.worker.js']) {
    assert.equal(headers(path, true)['Cross-Origin-Opener-Policy'], 'same-origin');
    assert.equal(headers(path, true)['Cross-Origin-Embedder-Policy'], 'credentialless');
  }
});

test('Supabase keeps sign-in isolated without requiring a reload of its in-memory session', () => {
  for (const path of ['/', '/sign-in', '/register', '/businesses']) {
    assert.equal(headers(path, false)['Cross-Origin-Opener-Policy'], 'same-origin');
    assert.equal(headers(path, false)['Cross-Origin-Embedder-Policy'], 'credentialless');
  }
});
