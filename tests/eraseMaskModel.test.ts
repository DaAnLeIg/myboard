import {describe,it,expect} from "vitest";
import {appendErasePoint,eraseMaskPath,localEraseStroke,parseEraseMask} from "../utils/eraseMaskModel";
describe("persistent object-local erasure",()=>{
 it("converts the entire gesture and brush radius through the inverse object transform",()=>{
  const s=localEraseStroke([{x:20,y:30},{x:30,y:30}],12,[0.5,0,0,0.25,-10,-5]);
  expect(s).toEqual({p:[[0,2.5],[5,2.5]],u:[6,0],v:[0,3]});
  expect(parseEraseMask(JSON.stringify([s]))).toEqual([s]);
  expect(eraseMaskPath([s]).match(/Z/g)).toHaveLength(3);
 });
 it("rejects invalid and oversized masks",()=>{
  expect(parseEraseMask("[]")).toEqual([]);
  expect(parseEraseMask(JSON.stringify([{p:[[1,2]],u:[Infinity,0],v:[0,1]}]))).toBeNull();
  expect(parseEraseMask(JSON.stringify([{p:Array(4097).fill([0,0]),u:[1,0],v:[0,1]}]))).toBeNull();
 });
 it("samples motion but preserves taps",()=>{
  const p=[{x:0,y:0}];appendErasePoint(p,{x:1,y:1});appendErasePoint(p,{x:5,y:0});
  expect(p).toEqual([{x:0,y:0},{x:5,y:0}]);
  expect(eraseMaskPath([localEraseStroke(p.slice(0,1),12,[1,0,0,1,0,0])])).toContain("Z");
 });
});
