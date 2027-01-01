import {describe,it,expect,vi} from "vitest";
import {createSecureRoomSync} from "../utils/secureRoomSync";
import type {RoomSnapshot} from "../utils/secureRoomApi";
const id="00000000-0000-4000-8000-000000000001";
const other="00000000-0000-4000-8000-000000000002";
function fixture(){
 const readRoom=vi.fn(async():Promise<RoomSnapshot>=>({role:"editor",objects:[]}));
 const writeObject=vi.fn(async()=>1);
 const api={readRoom,writeObject,uploadMedia:vi.fn(),downloadMedia:vi.fn()};
 const apply=vi.fn(),onDenied=vi.fn(),onError=vi.fn();
 const sync=createSecureRoomSync({room:id,api,apply,onDenied,onError});
 return {sync,api,apply,onDenied,onError};
}
describe("secure board synchronization",()=>{
 it("uses server revision and coalesces local edits",async()=>{
  const f=fixture();try{
   await f.sync.start();
   f.sync.change({id:other,layer:"text",payload:{text:"a"},deleted:false});
   f.sync.change({id:other,layer:"text",payload:{text:"ab"},deleted:false});
   await f.sync.flush();
   expect(f.api.writeObject).toHaveBeenCalledTimes(1);
   expect(f.api.writeObject).toHaveBeenCalledWith(id,{id:other,layer:"text",payload:{text:"ab"},deleted:false,base:0});
   f.api.writeObject.mockResolvedValue(2);
   f.sync.change({id:other,layer:"text",payload:null,deleted:true});await f.sync.flush();
   expect(f.api.writeObject).toHaveBeenLastCalledWith(id,{id:other,layer:"text",payload:null,deleted:true,base:1});
  }finally{f.sync.stop();}
 });
 it("stops writes when revoked; never falls back to public transport",async()=>{
  const f=fixture();try{
   f.api.readRoom.mockRejectedValue({code:"42501"});await f.sync.start();
   expect(f.onDenied).toHaveBeenCalledTimes(1);
   f.sync.change({id:other,layer:"draw",payload:{},deleted:false});await f.sync.flush();
   expect(f.api.writeObject).not.toHaveBeenCalled();
  }finally{f.sync.stop();}
 });
 it("keeps read access when an editor is downgraded during a write",async()=>{
  const f=fixture();try{
   await f.sync.start();f.api.readRoom.mockResolvedValue({role:"viewer",objects:[]});
   f.api.writeObject.mockRejectedValue({code:"42501"});
   f.sync.change({id:other,layer:"text",payload:{text:"draft"},deleted:false});await f.sync.flush();
   expect(f.onDenied).not.toHaveBeenCalled();
   f.sync.change({id:other,layer:"text",payload:{text:"blocked"},deleted:false});await f.sync.flush();
   expect(f.api.writeObject).toHaveBeenCalledTimes(1);
  }finally{f.sync.stop();}
 });
 it("keeps owner edits in a journal until acknowledged and replays after reload",async()=>{
  const f=fixture();f.api.readRoom.mockResolvedValue({role:"owner",objects:[]});
  let saved: {id:string;layer:"img"|"draw"|"text";payload:Record<string,unknown>|null;deleted:boolean;base:number}[]=[];const journal={load:()=>saved,save:(items:typeof saved)=>{saved=items;}};
  const onResumeRequired=vi.fn();const sync=createSecureRoomSync({room:id,api:f.api,apply:f.apply,onDenied:f.onDenied,onError:f.onError,journal,onResumeRequired});
  await sync.start();f.api.writeObject.mockRejectedValueOnce(new Error("offline"));
  sync.change({id:other,layer:"draw",payload:{x:1},deleted:false});expect(saved).toHaveLength(1);await sync.flush();expect(saved).toHaveLength(1);sync.stop();
  const resumed=createSecureRoomSync({room:id,api:f.api,apply:f.apply,onDenied:f.onDenied,onError:f.onError,journal,onResumeRequired});try{
   await resumed.start();expect(onResumeRequired).toHaveBeenCalled();await resumed.flush();expect(saved).toHaveLength(1);await resumed.resume();expect(saved).toHaveLength(0);
  }finally{resumed.stop();}
 });
 it("retries a failed image without blocking unrelated objects",async()=>{
  const f=fixture();try{
   f.api.readRoom.mockResolvedValue({role:"viewer",objects:[{id,layer:"img",payload:{mbStoragePath:"private"},revision:1,deleted:false},{id:other,layer:"text",payload:{text:"visible"},revision:1,deleted:false}]});
   f.apply.mockRejectedValueOnce(Error("temporary image download failure"));await f.sync.start();
   expect(f.apply).toHaveBeenCalledTimes(2);expect(f.onError).toHaveBeenCalledTimes(1);
   await f.sync.refresh();expect(f.apply).toHaveBeenCalledTimes(3);expect(f.apply).toHaveBeenLastCalledWith(expect.objectContaining({layer:"img"}));
  }finally{f.sync.stop();}
 });
 it("applies only new snapshots and surfaces stale revisions",async()=>{
  const f=fixture();try{
   const o={id:other,layer:"draw" as const,payload:{value:1},revision:3,deleted:false};
   f.api.readRoom.mockResolvedValue({role:"editor",objects:[o]});await f.sync.start();await f.sync.refresh();
   expect(f.apply).toHaveBeenCalledTimes(1);
   f.api.writeObject.mockRejectedValue({code:"40001"});
   f.sync.change({id:other,layer:"draw",payload:{value:2},deleted:false});await f.sync.flush();
   expect(f.onError).toHaveBeenCalledTimes(1);
   expect(f.api.writeObject).toHaveBeenCalledTimes(1);
  }finally{f.sync.stop();}
 });
});
