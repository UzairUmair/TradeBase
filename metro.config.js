const { getDefaultConfig } = require('expo/metro-config');
const webHeaders = require('./web-headers.cjs');

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('wasm');
config.server.enhanceMiddleware = (middleware) => (request, response, next) => {
  for (const [name, value] of Object.entries(webHeaders(new URL(request.url, 'http://localhost').pathname))) response.setHeader(name, value);
  return middleware(request, response, next);
};

module.exports = config;
