export interface CredentialStorage {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  clear(): Promise<void>;
}

export function memoryStorage(): CredentialStorage {
  let value: string | null = null;
  return { read: async () => value, write: async (next) => { value = next; }, clear: async () => { value = null; } };
}

export interface SecureStoreAdapter {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const KEY = 'tradebase.cloud.refresh.v1';
// Persist only ASCII URL + refresh token, never the large access JWT/user response.
export function nativeCredentialStorage(secure: SecureStoreAdapter): CredentialStorage {
  return {
    read: async () => {
      try { return await secure.getItemAsync(KEY); }
      catch { throw new Error('Cloud secure credential could not be read.'); }
    },
    write: async (value) => {
      if (value.length > 1800 || /[^\x20-\x7E]/.test(value)) throw new Error('Cloud credential exceeds secure storage limits.');
      try { await secure.setItemAsync(KEY, value); }
      catch { throw new Error('Cloud secure credential could not be saved. Sign in again.'); }
    },
    clear: async () => {
      try { await secure.deleteItemAsync(KEY); }
      catch { throw new Error('Cloud secure credential could not be removed. Retry sign-out.'); }
    },
  };
}
