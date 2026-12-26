import Dexie, { type Table } from "dexie";
import { supabase } from "../utils/supabaseClient";

export type ProjectRow = {
  id: string;
  name?: string;
  updated_at: string;
};

export type SyncStatus = "synced" | "pending";

/**
 * Local-First строка: весь fabric-объект в `fabric_json`, `id` = `drawing_id:object_id` как в Supabase.
 * `drawing_id` — id работы (`public.drawings`); в приложении: `?id` / `?drawing`, не `?room`.
 */
export interface CanvasObject {
  id: string;
  drawing_id: string;
  object_id: string;
  layer: "img" | "text" | "draw";
  fabric_json: Record<string, unknown>;
  last_updated: number;
  sync_status: SyncStatus;
}

class MyBoardDatabase extends Dexie {
  projects!: Table<ProjectRow, string>;
  canvas_objects!: Table<CanvasObject, string>;

  constructor() {
    super("MyBoardDB");
    this.version(1).stores({
      projects: "id, updated_at",
      canvas_objects: "id, drawing_id, object_id, layer, updated_at, dirty",
    });
    this.version(2)
      .stores({
        projects: "id, updated_at",
        canvas_objects:
          "id, drawing_id, object_id, layer, sync_status, [drawing_id+sync_status], last_updated",
      })
      .upgrade(async (trans) => {
        await trans.table("canvas_objects").toCollection().modify((row) => {
          const prior = row.fabric_json ?? row.payload ?? {};
          row.fabric_json = prior;
          const parsed = typeof row.updated_at === "string" ? Date.parse(row.updated_at) : Number(row.updated_at);
          row.last_updated = Number.isFinite(parsed) ? parsed : Date.now();
          row.sync_status = row.dirty === false ? "synced" : "pending";
        });
      });
  }
}

export const db = new MyBoardDatabase();

export async function upsertProjectLocal(row: ProjectRow): Promise<void> {
  await db.projects.put(row);
}

export async function upsertCanvasObjectLocal(row: CanvasObject, debugTag?: string): Promise<void> {
  if (debugTag) {
    console.log("[save:canvas] upsertCanvasObjectLocal", {
      id: row.id,
      object_id: row.object_id,
      layer: row.layer,
      sync_status: row.sync_status,
      from: debugTag,
    });
  }
  await db.transaction("rw", db.canvas_objects, async () => {
    const current = await db.canvas_objects.get(row.id);
    if (row.sync_status === "pending" && current) {
      row = { ...row, last_updated: Math.max(row.last_updated, current.last_updated + 1) };
    }
    await db.canvas_objects.put(row);
  });
}

export async function mergeRemoteCanvasObject(row: CanvasObject): Promise<boolean> {
  return db.transaction("rw", db.canvas_objects, async () => {
    const current = await db.canvas_objects.get(row.id);
    if (current && (current.sync_status === "pending" || current.last_updated >= row.last_updated)) return false;
    await db.canvas_objects.put(row);
    return true;
  });
}

export async function markCanvasObjectSynced(id: string): Promise<void> {
  await db.canvas_objects.update(id, {
    sync_status: "synced",
    last_updated: Date.now(),
  });
}

export async function replaceDrawingCanvasObjectsLocal(
  drawingId: string,
  objects: CanvasObject[],
): Promise<void> {
  await db.transaction("rw", db.canvas_objects, async () => {
    for (const row of objects) {
      if (row.drawing_id !== drawingId) continue;
      const current = await db.canvas_objects.get(row.id);
      if (!current || (current.sync_status !== "pending" && current.last_updated < row.last_updated)) {
        await db.canvas_objects.put(row);
      }
    }
  });
}

export async function getLocalCanvasObjectsByDrawingId(
  drawingId: string,
): Promise<CanvasObject[]> {
  return db.canvas_objects.where("drawing_id").equals(drawingId).toArray();
}

/** Все `canvas_objects` в Supabase для рисунка (как в UI-гидратации). */
export async function fetchCanvasObjectsFromSupabase(
  drawingId: string,
): Promise<CanvasObject[]> {
  const rows: CanvasObject[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("canvas_objects")
      .select("id,drawing_id,object_id,layer,payload,updated_at,last_sync_tstamp")
      .eq("drawing_id", drawingId).order("id").range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page.map(row => supabaseRowToCanvasObject({
      id: String(row.id), drawing_id: String(row.drawing_id), object_id: String(row.object_id),
      layer: String(row.layer), payload: row.payload,
      updated_at: String(row.updated_at ?? new Date().toISOString()),
    })));
    if (page.length < pageSize) return rows;
  }
}

/** Сопоставить строку Supabase → Local-First для `bulkPut`. */
export function supabaseRowToCanvasObject(row: {
  id: string;
  drawing_id: string;
  object_id: string;
  layer: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: any;
  updated_at: string;
}): CanvasObject {
  return {
    id: String(row.id),
    drawing_id: String(row.drawing_id),
    object_id: String(row.object_id),
    layer: row.layer === "img" || row.layer === "text" || row.layer === "draw" ? row.layer : "draw",
    fabric_json:
      row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
        ? (row.payload as Record<string, unknown>)
        : {},
    last_updated: new Date(row.updated_at).getTime(),
    sync_status: "synced",
  };
}

/** Минимальный снимок слоёв для согласования `canvas_objects` в MyBoardDB. */
type SnapshotForLocalObjects = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  imgLayer?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  textLayer?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  drawLayer?: any;
};

function layerObjectsForSnapshot(layer: unknown): unknown[] {
  if (layer && typeof layer === "object" && !Array.isArray(layer) && "objects" in layer) {
    const o = (layer as { objects?: unknown }).objects;
    return Array.isArray(o) ? o : [];
  }
  return [];
}

function readCollabId(obj: unknown): string | null {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return null;
  }
  const o = obj as Record<string, unknown>;
  if (typeof o.mbCollabId === "string" && o.mbCollabId.length > 0) {
    return o.mbCollabId;
  }
  if (typeof o.id === "string" && o.id.length > 0) {
    return o.id;
  }
  return null;
}

/**
 * Полная выгрузка снимка в `MyBoardDB`: каждое тело в снимке с `sync_status: 'pending'`,
 * отсутствующие в снимке локальные строки `drawing_id` удаляются (согласованность после `object:removed` и т.д.).
 */
export async function reconcileLocalCanvasObjectsFromSnapshot(
  drawingId: string,
  snapshot: SnapshotForLocalObjects,
): Promise<void> {
  console.log("[save:canvas] reconcileLocalCanvasObjectsFromSnapshot start", { drawingId });
  const t = Date.now();
  const rows: CanvasObject[] = [];
  const objectIds = new Set<string>();
  const layers: { layer: "img" | "text" | "draw"; items: unknown[] }[] = [
    { layer: "img", items: layerObjectsForSnapshot(snapshot?.imgLayer) },
    { layer: "text", items: layerObjectsForSnapshot(snapshot?.textLayer) },
    { layer: "draw", items: layerObjectsForSnapshot(snapshot?.drawLayer) },
  ];
  for (const { layer, items } of layers) {
    for (const item of items) {
      const objectId = readCollabId(item);
      if (!objectId) {
        console.warn("[save:canvas] reconcile: пропущен объект без mbCollabId/id", { layer });
        continue;
      }
      objectIds.add(objectId);
      const fabricJson = item as Record<string, unknown>;
      rows.push({
        id: `${drawingId}:${objectId}`,
        drawing_id: drawingId,
        object_id: objectId,
        layer,
        fabric_json: fabricJson,
        last_updated: t,
        sync_status: "pending",
      });
    }
  }
  let deletedN = 0;
  await db.transaction("rw", db.canvas_objects, async () => {
    const existing = await db.canvas_objects.where("drawing_id").equals(drawingId).toArray();
    for (const e of existing) {
      if (!objectIds.has(e.object_id) && e.fabric_json.mbDeleted !== true) {
        // Keep a durable deletion marker for disconnected clients.
        await db.canvas_objects.put({
          ...e, fabric_json: { mbDeleted: true, mbCollabId: e.object_id },
          last_updated: Math.max(t, e.last_updated + 1), sync_status: "pending",
        });
        deletedN += 1;
      }
    }
    for (const row of rows) {
      const prior = existing.find(e => e.id === row.id);
      if (prior && JSON.stringify(prior.fabric_json) === JSON.stringify(row.fabric_json)) continue;
      await db.canvas_objects.put({
        ...row, last_updated: Math.max(t, (prior?.last_updated ?? 0) + 1),
      });
    }
  });
  console.log("[save:canvas] reconcileLocalCanvasObjectsFromSnapshot done", {
    drawingId,
    put: rows.length,
    deleted: deletedN,
  });
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Все `pending` объекты → `canvas_objects` в Supabase (upsert), при успехе — `synced` в Dexie.
 */
let pushInFlight: Promise<void> | null = null;
let pushRequested = false;
export function pushChanges(): Promise<void> {
  if (pushInFlight) { pushRequested = true; return pushInFlight; }
  pushInFlight = (async () => {
    do {
      pushRequested = false;
      await pushPending();
    } while (pushRequested);
  })().finally(() => { pushInFlight = null; });
  return pushInFlight;
}

async function pushPending(): Promise<void> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  const pending = (await db.canvas_objects.where("sync_status").equals("pending").toArray())
    .filter(row => row.drawing_id !== "default" && !row.drawing_id.startsWith("draft:") &&
      !String(row.fabric_json.src ?? "").startsWith("data:") &&
      !String(row.fabric_json.src ?? "").startsWith("blob:"));
  const groups = new Map<string, CanvasObject[]>();
  for (const row of pending) {
    const group = groups.get(row.drawing_id) ?? [];
    group.push(row);
    groups.set(row.drawing_id, group);
  }
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i += 100) {
      const chunk = group.slice(i, i + 100);
      const now = new Date().toISOString();
      const batch = chunk.map(row => ({
        id: row.id, drawing_id: row.drawing_id, object_id: row.object_id, layer: row.layer,
        payload: row.fabric_json,
        updated_at: new Date(row.last_updated).toISOString(),
        last_updated_at: new Date(row.last_updated).toISOString(), last_sync_tstamp: now,
      }));
      const { error } = await supabase.from("canvas_objects").upsert(batch, { onConflict: "id" });
      if (error) { console.warn("Canvas sync failed", error.message); continue; }
      await db.transaction("rw", db.canvas_objects, async () => {
        for (const row of chunk) {
          const current = await db.canvas_objects.get(row.id);
          // An older acknowledgement cannot clear a newer edit.
          if (current?.sync_status === "pending" && current.last_updated === row.last_updated) {
            await db.canvas_objects.update(row.id, { sync_status: "synced" });
          }
        }
      });
    }
  }
}

export function pushChangesDebounced(ms = 300): void {
  if (pushTimer) {
    clearTimeout(pushTimer);
  }
  console.log("[save:canvas] pushChangesDebounced: scheduled", { delayMs: ms });
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void pushChanges();
  }, ms);
}
