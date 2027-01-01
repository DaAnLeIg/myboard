import type {CanvasSnapshot} from "./drawingsApi";
import type {SecureLayer} from "./secureRoomApi";
import {projectObjects} from "./portableBoard";
type Obj=Record<string,unknown>;
export type HistoryMutation={id:string;layer:SecureLayer;payload:Obj|null;deleted:boolean};
const layers=[["imgLayer","img"],["textLayer","text"],["drawLayer","draw"]] as const;
const same=(a:unknown,b:unknown):boolean=>{
 if(a===b)return true;
 if(!a||!b||typeof a!=="object"||typeof b!=="object")return false;
 if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((x,i)=>same(x,b[i]));
 const left=a as Obj,right=b as Obj;
 const ks=Object.keys(left).filter(k=>k!=="mbUpdatedAt"&&left[k]!==undefined).sort(),rs=Object.keys(right).filter(k=>k!=="mbUpdatedAt"&&right[k]!==undefined).sort();
 return ks.length===rs.length&&ks.every((k,i)=>k===rs[i]&&same(left[k],right[k]));
};
function indexed(objects:Obj[]){const m=new Map<string,Obj>();for(const o of objects){if(typeof o.mbCollabId!=="string"||!o.mbCollabId||m.has(o.mbCollabId))throw Error("Invalid history identity");m.set(o.mbCollabId,o);}return m;}
/** Apply only the changed history objects; preserve unrelated concurrent edits. */
export function secureHistoryTransition(live:CanvasSnapshot,from:CanvasSnapshot,to:CanvasSnapshot,room:string){
 const snapshot={...live,savedAt:new Date().toISOString()};const changes:HistoryMutation[]=[];
 for(const [key,layer] of layers){
  const before=indexed(projectObjects(from[key])),after=indexed(projectObjects(to[key])),current=indexed(projectObjects(live[key]));
  for(const id of new Set([...before.keys(),...after.keys()])){
   const a=before.get(id),b=after.get(id),actual=current.get(id);
   if(same(a,b))continue;
   if(!same(actual,a))throw Error("History conflict: object changed remotely");
   if(!b){current.delete(id);changes.push({id,layer,payload:null,deleted:true});continue;}
   const payload={...b};
   if(layer==="img"){if(typeof payload.mbStoragePath!=="string"||!payload.mbStoragePath.startsWith(room+"/"))throw Error("Private history image unavailable");delete payload.src;delete payload.crossOrigin;}
   current.set(id,b);changes.push({id,layer,payload,deleted:false});
  }
  snapshot[key]={...(live[key] as Obj),objects:[...current.values()]};
 }
 return {snapshot,changes};
}
