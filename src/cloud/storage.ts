export interface CredentialStorage {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  clear(): Promise<void>;
}

export function memoryStorage(): CredentialStorage {
  let value: string | null = null;
  return { read: async () => value, write: async (next) => { value = next; }, clear: async () => { value = null; } };
}

// OAuth transaction data is short-lived and tab-scoped (Firebase session ID,
// provider state and authorize URL only). It never contains an access token.
export function webSessionStorage(key: string): CredentialStorage {
  return {
    read: async () => { try { return typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(key); } catch { throw new Error('Sign-in could not resume in this tab. Start again.'); } },
    write: async value => { if (value.length > 4096) throw new Error('Sign-in transaction is invalid.'); try { sessionStorage.setItem(key, value); } catch { throw new Error('Sign-in could not be secured in this tab.'); } },
    clear: async () => { try { sessionStorage?.removeItem(key); } catch { throw new Error('Sign-in state could not be cleared.'); } },
  };
}

export interface SecureStoreAdapter {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const KEY = 'tradebase.cloud.refresh.v1';
// Persist only ASCII URL + refresh token, never the large access JWT/user response.
export function nativeCredentialStorage(secure: SecureStoreAdapter, key = KEY): CredentialStorage {
  return {
    read: async () => {
      try { return await secure.getItemAsync(key); }
      catch { throw new Error('Cloud secure credential could not be read.'); }
    },
    write: async (value) => {
      if (value.length > 1800 || /[^\x20-\x7E]/.test(value)) throw new Error('Cloud credential exceeds secure storage limits.');
      try { await secure.setItemAsync(key, value); }
      catch { throw new Error('Cloud secure credential could not be saved. Sign in again.'); }
    },
    clear: async () => {
      try { await secure.deleteItemAsync(key); }
      catch { throw new Error('Cloud secure credential could not be removed. Retry sign-out.'); }
    },
  };
}
