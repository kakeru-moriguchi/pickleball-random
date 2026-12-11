import { STORAGE_KEY, writeData, type SavedData } from "./storage";

// localStorage caches may lag between renderer processes, even while Web Locks
// serialize callers. IndexedDB holds only a revision and digests, never tables.
type Fence = { token: string; digest: string; pending?: string };
const database = "kakerun-pickle-save-guard-v1", store = "revision";
const unavailable = "保存の競合確認を利用できないため、自動保存を停止しています。ブラウザの保存設定をご確認ください。現在の表はJSONで退避できます。";
export class StorageConflictError extends Error { constructor() { super("別のタブで保存内容が更新されました。最新の保存内容を読み込んでください。"); } }

async function connect(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") throw new Error(unavailable);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(unavailable));
    request.onblocked = () => reject(new Error(unavailable));
  });
}
async function access(value?: Fence): Promise<Fence | undefined> {
  const db = await connect();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(store, value ? "readwrite" : "readonly");
      const request = value ? tx.objectStore(store).put(value, STORAGE_KEY) : tx.objectStore(store).get(STORAGE_KEY);
      tx.oncomplete = () => resolve(value ?? request.result);
      tx.onerror = tx.onabort = () => reject(new Error(unavailable));
    });
  } finally { db.close(); }
}
async function digest(raw: string | null) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(raw)));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
export async function readFencedSnapshot(storage: Pick<Storage, "getItem">) {
  const fence = await access(), raw = storage.getItem(STORAGE_KEY), actual = await digest(raw);
  if (fence) {
    if (typeof fence.token !== "string" || typeof fence.digest !== "string") throw new Error(unavailable);
    if (fence.digest !== actual && fence.pending !== actual) throw new StorageConflictError();
    // Under the write lock a pending record means an interrupted prior write.
    // Accept whichever of the before/after values was actually persisted.
    if (fence.pending) await access({ token: fence.token, digest: actual });
    return { raw, token: fence.token };
  }
  const token = crypto.randomUUID(); await access({ token, digest: actual });
  return { raw, token };
}
export async function writeFencedData(storage: Pick<Storage, "getItem" | "setItem">, data: SavedData, base: { raw: string | null; token: string | null }) {
  const previous = await access();
  if (!previous || previous.token !== base.token || storage.getItem(STORAGE_KEY) !== base.raw) throw new StorageConflictError();
  const raw = JSON.stringify(data), next = { token: crypto.randomUUID(), digest: previous.digest, pending: await digest(raw) };
  await access(next);
  try { writeData(storage, data); }
  catch (cause) { await access(previous); throw cause; }
  await access({ token: next.token, digest: next.pending });
  return { raw, token: next.token };
}

// Explicitly confirmed full reset can also repair mismatched guard metadata.
// Ordinary edits never bypass the revision/digest checks.
export async function resetFencedData(storage: Pick<Storage, "getItem" | "setItem">, data: SavedData, raw: string | null) {
  if (storage.getItem(STORAGE_KEY) !== raw) throw new StorageConflictError();
  const token = crypto.randomUUID(); await access({ token, digest: await digest(raw) });
  return writeFencedData(storage, data, { raw, token });
}
