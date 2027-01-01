import {describe,it,expect} from "vitest";
import {previewDimensions,ROOM_PHOTO_MAX_EDGE} from "../utils/roomPhoto";
describe("room photo sizing",()=>{
 it("limits the long edge without distortion",()=>{expect(previewDimensions(4000,3000)).toEqual({width:ROOM_PHOTO_MAX_EDGE,height:960});expect(previewDimensions(3000,4000)).toEqual({width:960,height:1280});});
 it("does not upscale or accept invalid dimensions",()=>{expect(previewDimensions(80,100)).toEqual({width:80,height:100});expect(()=>previewDimensions(0,2)).toThrow();});
});
