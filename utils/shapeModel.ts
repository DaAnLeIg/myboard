import { isShapeTool, isSolidTool, IDENTITY_ROTATION, type ShapeTool, type Quaternion } from "./shapePath";

/** Scalar JSON property is preserved by Fabric, Dexie, realtime and portable files. */
export const SHAPE_MODEL_KEY="mbShapeModel";
export type ShapeModel={v:1;tool:ShapeTool;x:number;y:number;size:number;q:Quaternion};
export function makeShapeModel(tool:ShapeTool,a:{x:number;y:number},b:{x:number;y:number}):ShapeModel {
  return {v:1,tool,x:(a.x+b.x)/2,y:(a.y+b.y)/2,size:Math.hypot(b.x-a.x,b.y-a.y),q:[...IDENTITY_ROTATION]};
}
export function parseShapeModel(value:unknown):ShapeModel|null {
  if(typeof value!=="string"||value.length>512)return null;
  try{
    const m=JSON.parse(value);
    if(!m||m.v!==1||typeof m.tool!=="string"||!isShapeTool(m.tool)||typeof m.x!=="number"||typeof m.y!=="number"||typeof m.size!=="number"||!Number.isFinite(m.x)||!Number.isFinite(m.y)||Math.abs(m.x)>32768||Math.abs(m.y)>32768||m.size<3||m.size>32768||!Number.isFinite(m.size)||!Array.isArray(m.q)||m.q.length!==4||!m.q.every((n:unknown)=>typeof n==="number"&&Number.isFinite(n)))return null;
    const norm=Math.hypot(...m.q);if(norm<.99||norm>1.01)return null;
    return {v:1,tool:m.tool,x:m.x,y:m.y,size:m.size,q:m.q.map((n:number)=>n/norm) as Quaternion};
  }catch{return null;}
}
export function shapeModelIsSolid(m:ShapeModel){return isSolidTool(m.tool);}
