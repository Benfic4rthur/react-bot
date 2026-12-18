// Only the spoken openings go to disk. Keep text out of the persistent keys.
export const READER_CACHE_BYTES = 3 * 1024 ** 3;

export async function audioId(job: string, key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const hash = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
  return `${job}:${hash}`;
}

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}

interface Entry {
  id: string;
  job: string;
  invalid?: boolean;
  used: number;
  size: number;
}

export class ReaderCache {
  private database?: Promise<IDBDatabase>;

  constructor(private readonly limit = READER_CACHE_BYTES) {}

  private async open() {
    if (!this.database) {
      const opening = indexedDB.open("reactbot-reader-v1", 1);
      opening.onupgradeneeded = () => {
        const db = opening.result;
        const entries = db.createObjectStore("entries", { keyPath: "id" });
        entries.createIndex("job", "job");
        entries.createIndex("used", "used");
        db.createObjectStore("audio");
        db.createObjectStore("stats");
      };
      this.database = request(opening);
      this.database.catch(() => {
        this.database = undefined;
      });
    }
    return this.database;
  }

  async read(id: string): Promise<Blob | undefined> {
    const db = await this.open();
    const tx = db.transaction(["entries", "audio"], "readwrite");
    const entries = tx.objectStore("entries");
    const entry: Entry | undefined = await request(entries.get(id));
    if (!entry) return;
    const blob = await request(tx.objectStore("audio").get(id));
    if (!(blob instanceof Blob) || blob.size !== entry.size) {
      entries.put({ ...entry, invalid: true });
      return;
    }
    entries.put({ ...entry, used: Date.now() });
    return blob;
  }

  // Serialize rotation, eviction and writes in a single IndexedDB transaction.
  async update(job: string, keep: ReadonlySet<string>, add?: { id: string; blob: Blob }) {
    const db = await this.open();
    const tx = db.transaction(["entries", "audio", "stats"], "readwrite");
    const entries = tx.objectStore("entries");
    const audio = tx.objectStore("audio");
    const stats = tx.objectStore("stats");
    let bytes: number = (await request(stats.get("bytes"))) ?? 0;
    function remove(entry: Entry) {
      bytes -= entry.size;
      entries.delete(entry.id);
      audio.delete(entry.id);
    }
    const existing: Entry[] = await request(entries.index("job").getAll(job));
    for (const entry of existing) {
      if (!keep.has(entry.id) || entry.invalid) remove(entry);
      else if (entry.id === add?.id) {
        entries.put({ ...entry, used: Date.now() });
        add = undefined;
      }
    }
    if (add && add.blob.size <= this.limit && keep.has(add.id)) {
      while (bytes + add.blob.size > this.limit) {
        const oldest = await request(entries.index("used").openCursor());
        if (!oldest) break;
        remove(oldest.value);
      }
      const size = add.blob.size;
      audio.put(add.blob, add.id);
      entries.put({ id: add.id, job, size, used: Date.now() });
      bytes += size;
    }
    stats.put(bytes, "bytes");
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  }
}

export const readerCache = new ReaderCache();
