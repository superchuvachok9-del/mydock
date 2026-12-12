export type LibraryProject<T = unknown> = {
  id: string
  name: string
  updatedAt: string
  data: T
}

const DB_NAME = 'roomcraft-library'
const STORE_NAME = 'projects'
const DB_VERSION = 1

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' })
        store.createIndex('updatedAt', 'updatedAt', { unique: false })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not open project library.'))
  })
}

async function withStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, mode)
    const request = action(transaction.objectStore(STORE_NAME))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Project library request failed.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('Project library transaction aborted.'))
    transaction.oncomplete = () => db.close()
  })
}

export async function listLibraryProjects<T = unknown>(): Promise<LibraryProject<T>[]> {
  const records = await withStore<LibraryProject<T>[]>('readonly', store => store.getAll())
  return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function saveLibraryProject<T>(project: LibraryProject<T>): Promise<void> {
  await withStore<IDBValidKey>('readwrite', store => store.put(project))
}

export async function loadLibraryProject<T = unknown>(id: string): Promise<LibraryProject<T> | undefined> {
  return withStore<LibraryProject<T> | undefined>('readonly', store => store.get(id))
}

export async function deleteLibraryProject(id: string): Promise<void> {
  await withStore<undefined>('readwrite', store => store.delete(id))
}
