// Authentication documents must retain their provider popup handle. SQLite is
// only opened after a full navigation to an isolated workspace document.
const authDocuments = new Set(['/', '/sign-in', '/register', '/verify', '/forgot-password', '/reset-password', '/auth-callback', '/cloud/oauth']);
module.exports = function webHeaders(pathname, firebaseEnabled = true) {
  const authentication = firebaseEnabled && authDocuments.has(pathname.replace(/\/$/, '') || '/');
  return {
    'Cross-Origin-Opener-Policy': authentication ? 'same-origin-allow-popups' : 'same-origin',
    // Firebase's cross-origin auth iframe has no matching embedder policy.
    // Blocking it loses the popup result even though Google's chooser opens.
    'Cross-Origin-Embedder-Policy': authentication ? 'unsafe-none' : 'credentialless',
  };
};
