import {describe,it,expect} from "vitest";
import {secureHistoryTransition} from "../utils/secureHistory";
import type {CanvasSnapshot} from "../utils/drawingsApi";
const path=(id:string,left=1)=>({mbCollabId:id,type:"Path",left,path:[["M",1,1],["L",2,2]]});
const snapshot=(...objects:unknown[]):CanvasSnapshot=>({imgLayer:{objects:[]},textLayer:{objects:[]},drawLayer:{objects},canvasWidth:100,canvasHeight:100,savedAt:"2026-12-31T00:00:00Z"});
describe("secure history",()=>{
 it("undo sends deletion while retaining unrelated objects",()=>{
  const mine=path("a"),other=path("b");
  const r=secureHistoryTransition(snapshot(mine,other),snapshot(mine),snapshot(),"room");
  expect(r.changes).toEqual([{id:"a",layer:"draw",payload:null,deleted:true}]);
  expect(r.snapshot.drawLayer).toEqual({objects:[other]});
 });
 it("redo sends the original object",()=>{
  const mine=path("a");
  const r=secureHistoryTransition(snapshot(),snapshot(),snapshot(mine),"room");
  expect(r.changes[0]).toEqual({id:"a",layer:"draw",payload:mine,deleted:false});
 });
 it("does not overwrite a concurrent change to the same object",()=>{
  expect(()=>secureHistoryTransition(snapshot(path("a",5)),snapshot(path("a")),snapshot(),"room")).toThrow("History conflict");
 });
});
