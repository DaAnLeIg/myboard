// Server-authoritative object transport. No broadcast carries a board payload.
import type { createSecureRoomApi, RoomObject, SecureLayer, RoomSnapshot } from "./secureRoomApi";
type Api=Pick<ReturnType<typeof createSecureRoomApi>,"readRoom"|"writeObject"|"uploadMedia"|"downloadMedia">;
type Mutation={id:string;layer:SecureLayer;payload:Record<string,unknown>|null;deleted:boolean};
type Options={room:string;api:Api;apply:(object:RoomObject)=>Promise<void>|void;onDenied:()=>void;onError:(error:unknown)=>void;onRole?:(role:RoomSnapshot["role"])=>void};
const denied=(error:unknown)=>typeof error==="object"&&error!==null&&"code" in error&&error.code==="42501";
/**
 * Serialize snapshot reads and object writes. An editor cannot silently replay a
 * stale write; the server's revision conflict is surfaced and state refreshed.
 * Pending writes for the same object collapse, so text input does not swamp RPCs.
 */
export function createSecureRoomSync({room,api,apply,onDenied,onError,onRole}:Options){
 const applied=new Map<string,number>();
 const pending=new Map<string,Mutation & {base:number}>();
 let closed=false, ready=false, role:RoomSnapshot["role"]="viewer";
 let tail=Promise.resolve(), timer:ReturnType<typeof setTimeout>|undefined;
 let poll:ReturnType<typeof setInterval>|undefined;
 function canWrite(){return role!=="viewer";}
 function stop(){closed=true;clearTimeout(timer);clearInterval(poll);pending.clear();}
 function fail(error:unknown){
  if(denied(error)){stop();onDenied();}
  else onError(error);
 }
 function enqueue(fn:()=>Promise<void>){
  tail=tail.then(async()=>{if(!closed)await fn();}).catch(fail);
  return tail;
 }
 async function refresh(){
  const snapshot=await api.readRoom(room);
  if(closed)return;
  role=snapshot.role;onRole?.(role);
  if(role==="viewer")pending.clear();
  for(const object of snapshot.objects){
   if((applied.get(object.id)??0)>=object.revision)continue;
   // Do not overwrite the presently edited object with an older snapshot.
   if(pending.has(object.id))continue;
   await apply(object);
   if(closed)return;
   applied.set(object.id,object.revision);
  }
  ready=true;
 }
 async function flush(){
  if(!ready)await refresh();
  if(closed || role==="viewer"){pending.clear();return;}
  const batch=[...pending.values()];pending.clear();
  for(const object of batch){
   if(closed)return;
   try{
    const revision=await api.writeObject(room,object);
    applied.set(object.id,revision);
    const newer=pending.get(object.id);
    if(newer?.base===object.base)pending.set(object.id,{...newer,base:revision});
   }catch(error){
    if(denied(error)){
     // A write can be denied by a role downgrade, not just revocation.
     // Re-read authorization: a viewer retains read access; a revoked actor does not.
     applied.delete(object.id);
     await refresh();
     if(!canWrite())return;
     throw error;
    }
    onError(error);
    applied.delete(object.id);
    pending.delete(object.id);
    // Pull the authoritative state, never blindly retry a rejected edit.
    await refresh();
   }
  }
 }
 return {
  start(){
   if(closed)return Promise.resolve();
   if(!poll)poll=setInterval(()=>{void enqueue(refresh);},2500);
   return enqueue(refresh);
  },
  refresh:()=>enqueue(refresh),
  change(object:Mutation){
   if(closed || (ready&&role==="viewer"))return;
   pending.set(object.id,{...object,base:pending.get(object.id)?.base??applied.get(object.id)??0});
   clearTimeout(timer);timer=setTimeout(()=>{void enqueue(flush);},180);
  },
  flush:()=>enqueue(flush),
  stop,
 };
}
