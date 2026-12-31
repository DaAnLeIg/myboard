import { describe, expect, it, vi } from "vitest";
import { restoreDeviceBoard } from "../utils/secureBoardRestore";
import type { CanvasSnapshot } from "../utils/drawingsApi";
import type { RoomObject } from "../utils/secureRoomApi";
const room="e527a87a-e031-46b1-8d3d-3f914cd1e0bc";
const source:CanvasSnapshot={canvasWidth:653,canvasHeight:800,savedAt:"2026-12-30T00:00:00Z",
 imgLayer:{objects:[{type:"Image",src:"data:image/png;base64,aGVsbG8=",left:20,top:30,mbStoragePath:"uploads/old.png"}]},
 textLayer:{objects:[{type:"Textbox",text:"Restore QA",left:40,top:80,fontSize:18,fill:"#000000"}]},
 drawLayer:{objects:[{type:"Path",path:[["M",10,10],["L",20,20]],stroke:"#000",strokeWidth:3}]}};
function fixture(){
 const saved:RoomObject[]=[];
 const api={createRoom:vi.fn(async()=>room),
  uploadMedia:vi.fn(async()=>room+"/9a210264-0b1a-46cb-9b18-9bf093557ef1.png"),
  writeObject:vi.fn(async(_:string,o:Omit<RoomObject,"revision">&{base:number})=>{saved.push({...o,revision:1});return 1;}),
  readRoom:vi.fn(async()=>({role:"owner" as const,objects:saved}))};
 return {api,saved};
}
describe("device board private recovery",()=>{
 it("creates a fresh owner room, preserves source, and uploads private media only",async()=>{
  const {api,saved}=fixture();const prior=JSON.stringify(source);
  const result=await restoreDeviceBoard(api,"QA",source);
  expect(result.room).toBe(room);expect(JSON.stringify(source)).toBe(prior);
  expect(saved).toHaveLength(3);expect(api.uploadMedia).toHaveBeenCalledTimes(1);
  const image=saved.find(o=>o.layer==="img")!;expect(image.payload?.src).toBeUndefined();
  expect(image.payload?.mbStoragePath).toMatch(new RegExp("^"+room+"/"));
  expect(saved.find(o=>o.layer==="text")?.payload?.text).toBe("Restore QA");
  expect(saved.find(o=>o.layer==="draw")?.payload?.path).toEqual([["M",10,10],["L",20,20]]);
 });
 it("refuses a public image URL before creating a room",async()=>{
  const {api}=fixture();
  await expect(restoreDeviceBoard(api,"QA",{...source,imgLayer:{objects:[{type:"Image",src:"https://example.com/private.png"}]}})).rejects.toThrow();
  expect(api.createRoom).not.toHaveBeenCalled();
 });
 it("fails closed when the restored data cannot be confirmed",async()=>{
  const {api}=fixture();api.readRoom.mockResolvedValue({role:"owner",objects:[]});
  await expect(restoreDeviceBoard(api,"QA",source)).rejects.toThrow("verification failed");
 });
});
