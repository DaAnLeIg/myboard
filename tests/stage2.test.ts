import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { makePortableBoard, validatePortableBoard, freshBoardIdentity, projectObjects } from "../utils/portableBoard";
import { planPdfPages } from "../utils/pdfPages";
import { shapePath } from "../utils/shapePath";
import { listLocalDrafts, putLocalCanvasSnapshot } from "../utils/localCanvasStore";
import { isAppLocale, IS_TEXT_RTL } from "../lib/locale-config";
import { tImpl } from "../lib/i18n-table";
import type { CanvasSnapshot } from "../utils/drawingsApi";
const board = (): CanvasSnapshot => ({
  canvasWidth: 653, canvasHeight: 1200, savedAt: new Date().toISOString(),
  imgLayer: { objects: [{ type: "Image", src: "data:image/png;base64,AAAA", width: 100, height: 200, mbStoragePath: "old" }] },
  textLayer: { objects: [{ type: "Textbox", text: "שלום", direction: "rtl", width: 300, fontSize: 14 }] },
  drawLayer: { objects: [{ type: "Path", path: [["M", 0, 0], ["L", 10, 20]], stroke: "#123456", mbCollabId: "old-id", mbUpdatedAt: Date.now() }] },
});
describe("portable format", () => {
  it("retains all layers and embedded images, not storage or board identity", () => {
    const parsed = validatePortableBoard(JSON.parse(makePortableBoard("Test", board())));
    expect(parsed.name).toBe("Test");
    const fresh = freshBoardIdentity(parsed.snapshot, () => "new-id");
    expect(projectObjects(fresh.imgLayer)[0]).toMatchObject({ src: "data:image/png;base64,AAAA", mbCollabId: "new-id" });
    expect(projectObjects(fresh.imgLayer)[0]).not.toHaveProperty("mbStoragePath");
    expect(projectObjects(fresh.textLayer)[0]).toMatchObject({ direction: "rtl", text: "שלום" });
    expect(projectObjects(fresh.drawLayer)[0]).toMatchObject({ mbCollabId: "new-id" });
    expect(projectObjects(board().drawLayer)[0]).toMatchObject({ mbCollabId: "old-id" });
  });
  it("rejects remote images, malicious nested types and oversized canvas", () => {
    const s = board(); projectObjects(s.imgLayer)[0].src = "https://outside.invalid/image.png";
    expect(() => makePortableBoard("bad", s)).toThrow();
    const nested = board(); projectObjects(nested.drawLayer)[0].fill = { type: "pattern", source: "https://outside.invalid" };
    expect(() => makePortableBoard("bad", nested)).toThrow();
    expect(() => makePortableBoard("large", { ...board(), canvasHeight: 90000 })).toThrow();
    expect(() => validatePortableBoard(JSON.parse('{"__proto__":{"polluted":true},"format":"myboard","version":1}'))).toThrow();
  });
});
describe("PDF pagination", () => {
  for (const paper of ["a4", "a3"] as const) {
    it(`preserves all rows in ${paper} and printable margins`, () => {
      const p = planPdfPages(653, 6000, paper);
      expect(p.pages.length).toBeGreaterThan(1);
      expect(p.pages.reduce((sum, page) => sum + page.pixelHeight, 0)).toBe(6000);
      let cursor = 0;
      for (const page of p.pages) {
        expect(page.top).toBe(cursor); cursor += page.pixelHeight;
        expect(page.mmHeight).toBeLessThanOrEqual(p.pageHeight - 2 * p.margin);
      }
    });
  }
});
it("creates shapes as portable paths and ignores negligible drags", () => {
  expect(shapePath("line", { x: 0, y: 0 }, { x: 1, y: 1 })).toBeNull();
  for (const shape of ["line", "rectangle", "circle", "arrow"] as const) {
    expect(shapePath(shape, { x: 10, y: 20 }, { x: 100, y: 110 })).toMatch(/^M /);
  }
});
it("offers Hebrew in RTL with translated commands", () => {
  expect(isAppLocale("he")).toBe(true);
  expect(IS_TEXT_RTL.he).toBe(true);
  expect(tImpl("he", "share.qr")).toContain("QR");
  expect(tImpl("he", "room.participantsAria", { a: 1, b: 10 })).toContain("10");
});
it("lists nonempty local drafts, not saved cloud rows or empty drafts", async () => {
  await putLocalCanvasSnapshot("draft:stage2", board(), true);
  await putLocalCanvasSnapshot("stage2-cloud", board(), false);
  await putLocalCanvasSnapshot("draft:empty", { ...board(), imgLayer: { objects: [] }, textLayer: { objects: [] }, drawLayer: { objects: [] } }, true);
  const drafts = await listLocalDrafts();
  expect(drafts.map(row => row.id)).toContain("draft:stage2");
  expect(drafts.map(row => row.id)).not.toContain("draft:empty");
  expect(drafts.map(row => row.id)).not.toContain("stage2-cloud");
});

it("localizes commands and privacy documentation in all eight requested languages",()=>{
  const keys=["locale.title","nav.newDoc","nav.more","nav.library","action.privacy","project.export","text.font","tools.pan","shape.dodecahedron","priv.title","priv.1p","priv.2p","priv.3p","priv.4p","priv.5p","priv.6p"] as const;
  for(const loc of ["he","ru","ar","zh","ja","cs","es-AR"] as const){
    expect(isAppLocale(loc)).toBe(true);
    for(const key of keys){
      expect(tImpl(loc,key),loc+":"+key).not.toBe(key);
      expect(tImpl(loc,key),loc+":"+key).not.toBe(tImpl("en",key));
    }
    expect(tImpl(loc,"room.participantsAria",{a:2,b:10})).toContain("10");
  }
});

import {buildInviteUrl,roleForRoom,parseGuestRole} from "../utils/roomAccess";
it("uses explicit guest access without exposing a saved drawing id or owner token",()=>{
  const room="76de590c-8fe3-4a5a-bf9b-de1c95af3067",store=new Map<string,string>();
  const storage={getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>{store.set(k,v);}};
  const url=new URL(buildInviteUrl("https://example.com",room,"viewer"));
  expect(url.pathname).toBe("/room/"+room);
  expect([...url.searchParams.entries()]).toEqual([["access","viewer"]]);
  expect(roleForRoom(room,"viewer",storage)).toBe("viewer");
  expect(roleForRoom(room,null,storage)).toBe("viewer");
  expect(parseGuestRole("owner")).toBeNull();
  expect(roleForRoom(room,"owner",storage)).toBe("viewer");
  storage.setItem("myboard.room-role.v1:"+room,"owner");
  expect(roleForRoom(room,"editor",storage)).toBe("owner");
});

it("keeps the named local save in the library after later autosave",async()=>{
  const id="draft:explicit-save";
  await putLocalCanvasSnapshot(id,board(),false,"Local QA");
  await putLocalCanvasSnapshot(id,{...board(),savedAt:new Date(Date.now()+1000).toISOString()},false);
  expect((await listLocalDrafts()).find(r=>r.id===id)?.savedName).toBe("Local QA");
});
