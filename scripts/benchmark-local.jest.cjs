/* global __dirname */
const path = require('node:path');
const { jest: projectConfig } = require('../package.json');

// Explicit opt-in: *.measure.js is outside Jest's default test filename patterns.
module.exports = {
  ...projectConfig,
  rootDir: path.resolve(__dirname, '..'),
  testMatch: ['<rootDir>/scripts/benchmark-local.measure.js'],
  testTimeout: 600_000,
  maxWorkers: 1,
};
