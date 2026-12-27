/** What the browser keeps between visits: the two drawings and the language. */
const DATABASE = 'electrical-lab';
const RECORDS = 'records';

/** Where older versions kept each record, as text in localStorage. They are read once and left there. */
const BEFORE: Record<string, string> = { circuit: 'bancada.circuito', house: 'bancada.casa' };

let database: IDBDatabase | null = null;
let loaded = new Map<string, unknown>();

const settled = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('IndexedDB'));
});

function open(): Promise<IDBDatabase> {
  const request = indexedDB.open(DATABASE, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(RECORDS);

  return settled(request);
}

function older(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(BEFORE[key]) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
}

/** Reads everything once, before the screens load. Without IndexedDB the app still opens, and only files are kept. */
export async function loadRecords(): Promise<void> {
  try {
    database = await open();
    const records = database.transaction(RECORDS).objectStore(RECORDS);
    const [keys, values] = await Promise.all([settled(records.getAllKeys()), settled(records.getAll())]);
    loaded = new Map(keys.map((key, index) => [String(key), values[index]]));
  } catch {
    database = null;
  }

  for (const key of Object.keys(BEFORE)) {
    const value = loaded.has(key) ? undefined : older(key);

    if (value !== undefined) {
      loaded.set(key, value);
      await saveRecord(key, value);
    }
  }
}

export const record = (key: string): unknown => loaded.get(key);

/** Resolves when the data is on disk. A full or blocked storage is not an error: the file is the safe copy. */
export function saveRecord(key: string, value: unknown): Promise<void> {
  return new Promise((resolve) => {
    if (!database) {
      resolve();

      return;
    }

    try {
      const work = database.transaction(RECORDS, 'readwrite');
      work.oncomplete = () => resolve();
      work.onabort = () => resolve();
      work.objectStore(RECORDS).put(value, key);
    } catch {
      resolve();
    }
  });
}
