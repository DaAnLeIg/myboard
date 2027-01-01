import {Path,util,type FabricObject,type Canvas,type StaticCanvas} from "fabric";
import {ERASE_MASK_KEY,parseEraseMask,localEraseStroke,eraseMaskPath,type XY} from "./eraseMaskModel";
import {SHAPE_MODEL_KEY} from "./shapeModel";
export {ERASE_MASK_KEY} from "./eraseMaskModel";
const raw=(o:FabricObject,key:string)=>(o as unknown as Record<string,unknown>)[key];
export function hydrateEraseMask(object:FabricObject,value:unknown=raw(object,ERASE_MASK_KEY)){
 const list=value===undefined||value===null?[]:parseEraseMask(value);
 if(!list)throw Error("Invalid erasure mask");
 if(!list.length){
  if(raw(object,ERASE_MASK_KEY)!==undefined||object.clipPath?.excludeFromExport){object.set({clipPath:undefined,[ERASE_MASK_KEY]:undefined,dirty:true} as object);}
  return;
 }
 const d=eraseMaskPath(list);if(!d)throw Error("Invalid erasure geometry");
 const clip=new Path(d,{fill:"#000",strokeWidth:0,stroke:null,originX:"center",originY:"center",inverted:true,excludeFromExport:true,objectCaching:false});
 clip.set({left:clip.pathOffset.x,top:clip.pathOffset.y});
 object.set({clipPath:clip,[ERASE_MASK_KEY]:JSON.stringify(list),[SHAPE_MODEL_KEY]:undefined,dirty:true} as object);
 object.setCoords();
}
export function hydrateCanvasMasks(canvas:Canvas|StaticCanvas){for(const o of canvas.getObjects())hydrateEraseMask(o);}
export function serializeMaskedLayer(canvas:Canvas,props:string[]){
 const layer=canvas.toObject([...props,ERASE_MASK_KEY]) as {objects?:Record<string,unknown>[]};
 for(const obj of layer.objects??[])if(obj[ERASE_MASK_KEY]!==undefined)delete obj.clipPath;
 return layer;
}
/** Sample the actually visible pixels in the intersection, not merely a shape's bounding box. */
export function eraseHitsObject(object:FabricObject,points:XY[],radius:number):boolean{
 if(!object.visible||!points.length)return false;
 const r=object.getBoundingRect();
 const left=Math.max(r.left,Math.min(...points.map(p=>p.x))-radius),top=Math.max(r.top,Math.min(...points.map(p=>p.y))-radius);
 const right=Math.min(r.left+r.width,Math.max(...points.map(p=>p.x))+radius),bottom=Math.min(r.top+r.height,Math.max(...points.map(p=>p.y))+radius);
 if(right<=left||bottom<=top)return false;
 const scale=Math.min(1,320/Math.max(right-left,bottom-top)),canvas=document.createElement("canvas");
 canvas.width=Math.max(1,Math.ceil((right-left)*scale));canvas.height=Math.max(1,Math.ceil((bottom-top)*scale));
 try{
  const ctx=canvas.getContext("2d",{willReadFrequently:true});if(!ctx)return false;
  ctx.setTransform(scale,0,0,scale,-left*scale,-top*scale);
  object.render(ctx);
  ctx.globalCompositeOperation="destination-in";
  ctx.fillStyle="#000";
  ctx.fill(new Path2D(eraseMaskPath([localEraseStroke(points,radius,[1,0,0,1,0,0])])));
  const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  for(let i=3;i<data.length;i+=4)if(data[i]>1)return true;
  return false;
 }catch{
  // Legacy external images can be tainted; avoid accidentally erasing unrelated shapes.
  return object.type.toLowerCase()==="image";
 }finally{canvas.width=1;canvas.height=1;}
}
export function eraseFromObject(object:FabricObject,points:XY[],radius:number):boolean{
 if(raw(object,"globalCompositeOperation")==="destination-out"||!eraseHitsObject(object,points,radius))return false;
 const prior=raw(object,ERASE_MASK_KEY),list=prior===undefined?[]:parseEraseMask(prior);
 if(!list)throw Error("Invalid erasure mask");
 const inverse=util.invertTransform(object.calcTransformMatrix());
 const next=JSON.stringify([...list,localEraseStroke(points,radius,inverse)]);
 if(!parseEraseMask(next))throw Error("Erasure mask limit exceeded");
 hydrateEraseMask(object,next);return true;
}
