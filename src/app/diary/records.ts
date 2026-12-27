/**
 * Where the diary is stored in this browser. Changes given together are stored together or not
 * at all.
 */
export type Changes = Map<string, unknown>;

export const LOCK = 'diary.lock';
export const SEALED = 'diary.sealed.';
export const DAMAGED = 'diary.damaged.';
/** Another version of a day that already has a record. Merged as soon as the diary is unlocked. */
export const RIVAL = 'diary.rival.';

/** The files of photos and videos, encrypted. */
export const MEDIA = 'diary.media.';

const STORE = 'records';

const starting = (prefix: string) => IDBKeyRange.bound(prefix, `${prefix}\uffff`);

const result = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const finished = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Not stored'));
  });

export class Records {
  private opened?: Promise<IDBDatabase>;

  private open(): Promise<IDBDatabase> {
    this.opened ??= this.connect().catch((error) => {
      this.opened = undefined;
      throw error;
    });
    return this.opened;
  }

  private async connect(): Promise<IDBDatabase> {
    const request = indexedDB.open('diary', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    const db = await result(request);
    const forget = () => (this.opened = undefined);
    db.onclose = forget;
    db.onversionchange = () => {
      db.close();
      forget();
    };
    try {
      await this.moveIn(db);
    } catch (error) {
      db.close();
      throw error;
    }
    return db;
  }

  /** The diary used to live in localStorage. Each record is removed there once it is stored here. */
  private async moveIn(db: IDBDatabase) {
    const old = new Map<string, string>();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (key === LOCK || key.startsWith(SEALED) || key.startsWith(DAMAGED)) {
        old.set(key, localStorage.getItem(key)!);
      }
    }
    if (!old.size) return;
    const transaction = db.transaction(STORE, 'readwrite', { durability: 'strict' });
    const done = finished(transaction);
    const store = transaction.objectStore(STORE);
    const moved = [...old].map(([key, value]) => {
      const request = store.get(key);
      request.onsuccess = () => {
        const present = request.result as unknown;
        if (present === undefined) store.put(value, key);
        else if (present !== value) {
          // A tab still running the older version wrote this.
          if (key.startsWith(SEALED)) {
            store.put(value, `${RIVAL}${key.slice(SEALED.length)}.${Date.now()}`);
          } else old.delete(key);
        }
      };
      return key;
    });
    await done;
    for (const key of moved) {
      // Whatever was written there in the meantime moves in next time.
      if (old.has(key) && localStorage.getItem(key) === old.get(key)) localStorage.removeItem(key);
    }
  }

  async get<T>(key: string): Promise<T | undefined> {
    const db = await this.open();
    return result(db.transaction(STORE).objectStore(STORE).get(key) as IDBRequest<T | undefined>);
  }

  /** Everything stored under names that start with the prefix, without the prefix. */
  async all(prefix: string): Promise<Map<string, string>> {
    const store = (await this.open()).transaction(STORE).objectStore(STORE);
    const [keys, values] = await Promise.all([
      result(store.getAllKeys(starting(prefix))),
      result(store.getAll(starting(prefix)) as IDBRequest<string[]>),
    ]);
    return new Map(keys.map((key, i) => [String(key).slice(prefix.length), values[i]]));
  }

  /** The names that start with the prefix, without the prefix. */
  async names(prefix: string): Promise<string[]> {
    const store = (await this.open()).transaction(STORE).objectStore(STORE);
    const keys = await result(store.getAllKeys(starting(prefix)));
    return keys.map((key) => String(key).slice(prefix.length));
  }

  async count(prefix: string): Promise<number> {
    const db = await this.open();
    return result(db.transaction(STORE).objectStore(STORE).count(starting(prefix)));
  }

  /** Stores every change, or none of them if it throws. Null removes a record. */
  async write(changes: Changes, durability: IDBTransactionDurability = 'relaxed'): Promise<void> {
    if (!changes.size) return;
    const transaction = (await this.open()).transaction(STORE, 'readwrite', { durability });
    const done = finished(transaction);
    const store = transaction.objectStore(STORE);
    try {
      for (const [key, value] of changes) {
        if (value === null) store.delete(key);
        else store.put(value, key);
      }
      // Without this, closing the page could still undo the change.
      transaction.commit();
    } catch (error) {
      done.catch(() => {});
      transaction.abort();
      throw error;
    }
    await done;
  }

  /** Stores a record unless there is one already. Returns whether it was stored. */
  async add(key: string, value: unknown): Promise<boolean> {
    const db = await this.open();
    const transaction = db.transaction(STORE, 'readwrite', { durability: 'strict' });
    const done = finished(transaction);
    const store = transaction.objectStore(STORE);
    let added = false;
    const request = store.getKey(key);
    request.onsuccess = () => {
      added = request.result === undefined;
      if (added) store.put(value, key);
    };
    await done;
    return added;
  }
}
