import type { CanvasSnapshot } from "./drawingsApi";

const DB_NAME = "myboard-local";
const DB_VERSION = 1;
const STORE_SNAPSHOTS = "canvas_snapshots";

export type LocalCanvasSnapshotRow = {
  id: string;
  snapshot: CanvasSnapshot;
  updatedAt: number;
  pendingSync: boolean;
  savedName?: string;
  secureRoom?: boolean;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
}

export async function putLocalCanvasSnapshot(
  id: string,
  snapshot: CanvasSnapshot,
  pendingSync: boolean,
  savedName?: string,
  secureRoom?: boolean,
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SNAPSHOTS, "readwrite");
    const store = tx.objectStore(STORE_SNAPSHOTS);
    const existing = store.get(id);
    existing.onsuccess = () => {
      const prior = existing.result as LocalCanvasSnapshotRow | undefined;
      // An older network acknowledgement must not overwrite a newer local save.
      if (prior && Date.parse(prior.snapshot.savedAt) > Date.parse(snapshot.savedAt)) return;
      store.put({ id, snapshot, updatedAt: Date.now(), pendingSync, savedName:savedName??prior?.savedName, secureRoom:secureRoom??prior?.secureRoom } satisfies LocalCanvasSnapshotRow);
    };
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed"));
  });
  db.close();
}

export async function getLocalCanvasSnapshot(
  id: string,
): Promise<LocalCanvasSnapshotRow | null> {
  const db = await openDb();
  const row = await new Promise<LocalCanvasSnapshotRow | null>((resolve, reject) => {
    const tx = db.transaction(STORE_SNAPSHOTS, "readonly");
    const req = tx.objectStore(STORE_SNAPSHOTS).get(id);
    req.onsuccess = () => resolve((req.result as LocalCanvasSnapshotRow | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
  });
  db.close();
  return row;
}

export type LocalDraftInfo = { id: string; updatedAt: number; savedName?:string; secureRoom?:boolean };
/** List recoverable drafts without keeping complete image snapshots in React state. */
export async function listLocalDrafts(): Promise<LocalDraftInfo[]> {
  const db = await openDb();
  try {
    return await new Promise<LocalDraftInfo[]>((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, "readonly");
      const req = tx.objectStore(STORE_SNAPSHOTS).openCursor(IDBKeyRange.bound("draft:", "draft:\uffff"));
      const result: LocalDraftInfo[] = [];
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) { resolve(result.sort((a, b) => b.updatedAt - a.updatedAt)); return; }
        const row = cursor.value as LocalCanvasSnapshotRow;
        if (row.savedName || [row.snapshot.imgLayer, row.snapshot.textLayer, row.snapshot.drawLayer].some(
          layer => layer && typeof layer === "object" && Array.isArray((layer as { objects?: unknown[] }).objects)
            && ((layer as { objects: unknown[] }).objects.length > 0)
        )) result.push({ id: row.id, updatedAt: row.updatedAt, savedName:row.savedName, secureRoom:row.secureRoom });
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  } finally { db.close(); }
}
