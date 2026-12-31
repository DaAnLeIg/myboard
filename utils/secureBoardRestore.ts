import type { CanvasSnapshot } from "./drawingsApi";
import type { createSecureRoomApi, SecureLayer } from "./secureRoomApi";
import { freshBoardIdentity, projectObjects, validatePortableBoard } from "./portableBoard";
type Api=Pick<ReturnType<typeof createSecureRoomApi>,"createRoom"|"uploadMedia"|"writeObject"|"readRoom">;
function canonical(value:unknown):string{
 if(value===null||typeof value!=="object")return JSON.stringify(value);
 if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
 const rec=value as Record<string,unknown>;return "{"+Object.keys(rec).sort().map(k=>JSON.stringify(k)+":"+canonical(rec[k])).join(",")+"}";
}
const layers=[["imgLayer","img"],["textLayer","text"],["drawLayer","draw"]] as const;
/** Copies only a device-provided snapshot. Never claims a legacy cloud room,
 * reads a public URL, or updates the source. A failed copy is not opened. */
export async function restoreDeviceBoard(api:Api,name:string,source:CanvasSnapshot){
 const validated=validatePortableBoard({format:"myboard",version:1,name,snapshot:JSON.parse(JSON.stringify(source))});
 const snapshot=freshBoardIdentity(validated.snapshot,()=>crypto.randomUUID());
 const prepared:{layer:SecureLayer;object:Record<string,unknown>;blob?:Blob}[]=[];
 for(const [key,layer] of layers)for(const object of projectObjects(snapshot[key])){
  const payload={...object}; let blob:Blob|undefined;
  if(layer==="img"){
   if(typeof payload.src!=="string"||!payload.src.startsWith("data:image/"))throw new Error("Image is not embedded");
   blob=await (await fetch(payload.src)).blob();
   if(!blob.size||blob.size>10*1024*1024)throw new Error("Image exceeds private storage limit");
   delete payload.src;delete payload.crossOrigin;
  }
  delete payload.mbStoragePath;
  if(new Blob([JSON.stringify(payload)]).size>1024*1024)throw new Error("Object exceeds private server limit");
  prepared.push({layer,object:payload,blob});
 }
 const room=await api.createRoom();
 for(const {layer,object,blob} of prepared){
  if(blob)object.mbStoragePath=await api.uploadMedia(room,blob);
  await api.writeObject(room,{id:String(object.mbCollabId),layer,payload:object,base:0,deleted:false});
 }
 const restored=await api.readRoom(room);
 const expected=new Map(prepared.map(item=>[item.object.mbCollabId,item]));
 if(restored.role!=="owner"||restored.objects.length!==prepared.length||restored.objects.some(item=>{const match=expected.get(item.id);return item.deleted||item.revision!==1||match?.layer!==item.layer||canonical(match.object)!==canonical(item.payload);}))throw new Error("Private restore verification failed");
 return {room,snapshot,name:validated.name};
}
