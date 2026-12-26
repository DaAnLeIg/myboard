import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { buildSnapshotFromObjectRows } from "../utils/snapshotLayerRouting";
import { getLocalCanvasSnapshot, putLocalCanvasSnapshot } from "../utils/localCanvasStore";
import type { CanvasSnapshot } from "../utils/drawingsApi";

const snapshot = (t: number): CanvasSnapshot => ({
  imgLayer: { objects: [] }, textLayer: { objects: [] },
  drawLayer: { objects: [{ type: "Path", mbCollabId: "a" }, { type: "Path", mbCollabId: "b" }] },
  canvasHeight: 640, savedAt: new Date(t).toISOString(),
});
describe("board recovery", () => {
  it("never lets an older acknowledgement overwrite a newer local snapshot", async () => {
    await putLocalCanvasSnapshot("test-board", snapshot(2000), true);
    await putLocalCanvasSnapshot("test-board", snapshot(1000), false);
    expect(await getLocalCanvasSnapshot("test-board")).toMatchObject({ pendingSync: true, snapshot: snapshot(2000) });
  });
  it("keeps distinct boards isolated", async () => {
    await putLocalCanvasSnapshot("board-one", snapshot(3000), true);
    await putLocalCanvasSnapshot("board-two", snapshot(4000), false);
    expect((await getLocalCanvasSnapshot("board-one"))?.snapshot.savedAt).toBe(snapshot(3000).savedAt);
  });
  it("merges partial object rows, without deleting unrelated base objects", () => {
    const merged = buildSnapshotFromObjectRows([{ object_id: "a", layer: "draw", fabric_json: { type: "Path", mbCollabId: "a", stroke: "red" }, last_updated: 2000 }], snapshot(1000));
    expect(merged.drawLayer).toMatchObject({ objects: [{ mbCollabId: "a", stroke: "red" }, { mbCollabId: "b" }] });
  });
  it("respects newer deletion markers", () => {
    const merged = buildSnapshotFromObjectRows([{ object_id: "a", layer: "draw", fabric_json: { mbDeleted: true }, last_updated: 2000 }], snapshot(1000));
    expect(merged.drawLayer).toMatchObject({ objects: [{ mbCollabId: "b" }] });
  });
});

vi.mock("../utils/supabaseClient", () => ({ supabase: { from: vi.fn() } }));
import { db, mergeRemoteCanvasObject, upsertCanvasObjectLocal } from "../lib/db";
it("preserves a pending local edit on incoming stale remote data", async () => {
  const row = { id: "test:1", drawing_id: "test", object_id: "1", layer: "draw" as const,
    fabric_json: { value: "local" }, last_updated: 100, sync_status: "pending" as const };
  await upsertCanvasObjectLocal(row);
  const applied = await mergeRemoteCanvasObject({ ...row, fabric_json: { value: "remote" }, last_updated: 99, sync_status: "synced" });
  expect(applied).toBe(false);
  expect((await db.canvas_objects.get(row.id))?.fabric_json).toEqual({ value: "local" });
});
