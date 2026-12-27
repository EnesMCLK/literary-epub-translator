const DB_NAME = 'lit-translator-db';
const STORE_FILES = 'files';
const STORE_TM_CACHE = 'tm_cache';
const DB_VERSION = 2;

export interface StorageUsage {
  usedBytes: number;
  fileCount: number;
  tmEntryCount: number;
}

interface TMCacheRecord {
  translation: string;
  updatedAt: number;
}

/**
 * Generates a collision-resistant, language- and model-scoped Translation Memory key.
 * Fixes the previous localStorage cross-language cache collision bug.
 */
export function buildTranslationMemoryKey(
  providerId: string,
  modelId: string,
  sourceLanguage: string,
  targetLanguage: string,
  strategyFingerprint: string,
  normalizedHtml: string
): string {
  // FNV-1a 64-bit style dual 32-bit hash for low collision probability
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < normalizedHtml.length; i++) {
    const ch = normalizedHtml.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hashStr = `${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}-${normalizedHtml.length.toString(36)}`;
  return `v3|${providerId}|${modelId}|${sourceLanguage.toLowerCase()}->${targetLanguage.toLowerCase()}|${strategyFingerprint}|${hashStr}`;
}

export class FileStorageService {
  private db: IDBDatabase | null = null;
  private initPromise: Promise<void> | null = null;

  async init(): Promise<void> {
    if (this.db) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise<void>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        this.initPromise = null;
        reject(new Error('IndexedDB initialization timed out.'));
      }, 5000);

      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onerror = () => {
          clearTimeout(timeoutId);
          this.initPromise = null;
          reject(request.error);
        };

        request.onsuccess = () => {
          clearTimeout(timeoutId);
          this.db = request.result;
          resolve();
        };

        request.onupgradeneeded = (event) => {
          const db = (event.target as IDBOpenDBRequest).result;
          if (!db.objectStoreNames.contains(STORE_FILES)) {
            db.createObjectStore(STORE_FILES);
          }
          if (!db.objectStoreNames.contains(STORE_TM_CACHE)) {
            db.createObjectStore(STORE_TM_CACHE);
          }
        };
      } catch (err) {
        clearTimeout(timeoutId);
        this.initPromise = null;
        reject(err);
      }
    });

    return this.initPromise;
  }

  async saveFile(id: string, file: Blob): Promise<void> {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction([STORE_FILES], 'readwrite');
      const store = transaction.objectStore(STORE_FILES);
      const request = store.put(file, id);

      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async getFile(id: string): Promise<Blob | null> {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction([STORE_FILES], 'readonly');
      const store = transaction.objectStore(STORE_FILES);
      const request = store.get(id);

      request.onsuccess = () => resolve((request.result as Blob) || null);
      request.onerror = () => reject(request.error);
    });
  }

  async deleteFile(id: string): Promise<void> {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction([STORE_FILES], 'readwrite');
      const store = transaction.objectStore(STORE_FILES);
      const request = store.delete(id);

      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  // --- IndexedDB Translation Memory Cache (replaces 5MB-limited localStorage cache) ---

  async getCachedTranslation(key: string): Promise<string | null> {
    try {
      await this.init();
      return await new Promise((resolve) => {
        const transaction = this.db!.transaction([STORE_TM_CACHE], 'readonly');
        const store = transaction.objectStore(STORE_TM_CACHE);
        const request = store.get(key);
        request.onsuccess = () => {
          const rec = request.result as TMCacheRecord | undefined;
          resolve(rec?.translation ?? null);
        };
        request.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  async setCachedTranslation(key: string, translation: string): Promise<void> {
    try {
      await this.init();
      await new Promise<void>((resolve) => {
        const transaction = this.db!.transaction([STORE_TM_CACHE], 'readwrite');
        const store = transaction.objectStore(STORE_TM_CACHE);
        const record: TMCacheRecord = { translation, updatedAt: Date.now() };
        const request = store.put(record, key);
        request.onsuccess = () => resolve();
        request.onerror = () => resolve();
      });
    } catch {
      // Non-fatal cache write error
    }
  }

  async clearTranslationCache(): Promise<void> {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction([STORE_TM_CACHE], 'readwrite');
      const store = transaction.objectStore(STORE_TM_CACHE);
      const request = store.clear();
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async clearAll(): Promise<void> {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction([STORE_FILES, STORE_TM_CACHE], 'readwrite');
      transaction.objectStore(STORE_FILES).clear();
      transaction.objectStore(STORE_TM_CACHE).clear();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }

  async getUsage(): Promise<StorageUsage> {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db!.transaction([STORE_FILES, STORE_TM_CACHE], 'readonly');
      const fileStore = transaction.objectStore(STORE_FILES);
      const tmStore = transaction.objectStore(STORE_TM_CACHE);

      let size = 0;
      let count = 0;
      let tmEntryCount = 0;

      const cursorRequest = fileStore.openCursor();
      cursorRequest.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (cursor) {
          const storedBlob = cursor.value as Blob;
          size += storedBlob?.size || 0;
          count++;
          cursor.continue();
        }
      };

      const tmCountReq = tmStore.count();
      tmCountReq.onsuccess = () => {
        tmEntryCount = tmCountReq.result || 0;
      };

      transaction.oncomplete = () => resolve({ usedBytes: size, fileCount: count, tmEntryCount });
      transaction.onerror = () => reject(transaction.error);
    });
  }
}

export const fileStorage = new FileStorageService();
