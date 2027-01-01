// Server-authoritative synchronization with an owner-only durable pending journal.
import type { createSecureRoomApi, RoomObject, SecureLayer, RoomSnapshot } from "./secureRoomApi";
type Api=Pick<ReturnType<typeof createSecureRoomApi>,"readRoom"|"writeObject"|"uploadMedia"|"downloadMedia">;
type Mutation={id:string;layer:SecureLayer;payload:Record<string,unknown>|null;deleted:boolean};
type Pending=Mutation & {base:number};
type Journal={load():Pending[];save(items:Pending[]):void};
type Options={room:string;api:Api;apply:(object:RoomObject)=>Promise<void>|void;onDenied:()=>void;onError:(error:unknown)=>void;onRole?:(role:RoomSnapshot["role"])=>void;journal?:Journal;onResumeRequired?:()=>void};
const denied=(error:unknown)=>typeof error==="object"&&error!==null&&"code" in error&&error.code==="42501";
const permanent=(error:unknown)=>typeof error==="object"&&error!==null&&"code" in error&&["22023","40001","23514","23505"].includes(String(error.code));
export function createSecureRoomSync({room,api,apply,onDenied,onError,onRole,journal,onResumeRequired}:Options){
 const applied=new Map<string,number>(),pending=new Map<string,Pending>(),recoveredIds=new Set<string>();
 let closed=false,ready=false,role:RoomSnapshot["role"]="viewer",paused=false;
 let tail=Promise.resolve(),timer:ReturnType<typeof setTimeout>|undefined,poll:ReturnType<typeof setInterval>|undefined;
 if(journal)try{for(const item of journal.load()){pending.set(item.id,{...item,base:0});recoveredIds.add(item.id);}paused=pending.size>0;}catch(e){onError(e);}
 function persist(){if(journal)try{journal.save([...pending.values()]);}catch(e){onError(e);}}
 function pause(){if(journal&&pending.size&&!paused){paused=true;onResumeRequired?.();}}
 function stop(){closed=true;clearTimeout(timer);clearInterval(poll);}
 function fail(error:unknown){if(denied(error)){stop();onDenied();}else{pause();onError(error);}}
 function enqueue(fn:()=>Promise<void>){tail=tail.then(async()=>{if(!closed)await fn();}).catch(fail);return tail;}
 async function refresh(){
  const snapshot=await api.readRoom(room);if(closed)return;
  role=snapshot.role;onRole?.(role);
  if(role==="viewer"){pending.clear();persist();}
  for(const object of snapshot.objects){
   if((applied.get(object.id)??0)>=object.revision||pending.has(object.id))continue;
   // A temporarily unavailable photo must not stall other updates or mark itself as applied.
   try{await apply(object);}catch(error){if(closed)return;onError(error);continue;}
   if(closed)return;applied.set(object.id,object.revision);
  }
  ready=true;
 }
 async function flush(){
  if(paused)return;
  if(!ready)await refresh();
  if(closed||role==="viewer"){pending.clear();persist();return;}
  for(const object of [...pending.values()]){
   if(closed||paused)return;
   if(pending.get(object.id)!==object)continue;
   try{
    const revision=await api.writeObject(room,object);
    if(closed)return; // A reload retains the journal and safely retries the same object ID.
    const newer=pending.get(object.id);
    if(newer===object)pending.delete(object.id);
    else if(newer)pending.set(object.id,{...newer,base:revision});
    if(recoveredIds.delete(object.id))applied.delete(object.id);else applied.set(object.id,revision);
    persist();
   }catch(error){
    if(denied(error)){
     applied.delete(object.id);await refresh();
     if((role as RoomSnapshot["role"])==="viewer")return;
     throw error;
    }
    onError(error);
    if(journal&&!permanent(error)){pause();return;}
    if(journal){pause();return;} // Keep even invalid owner edits for manual recovery, never discard silently.
    applied.delete(object.id);if(pending.get(object.id)===object)pending.delete(object.id);
    await refresh();
   }
  }
  if(journal)await refresh();
 }
 return {
  start(){if(closed)return Promise.resolve();if(paused)onResumeRequired?.();if(!poll)poll=setInterval(()=>{void enqueue(async()=>{await refresh();if(pending.size&&!paused)await flush();});},2500);return enqueue(refresh);},
  refresh:()=>enqueue(refresh),
  change(object:Mutation){if(closed||(ready&&role==="viewer"))return;pending.set(object.id,{...object,base:pending.get(object.id)?.base??applied.get(object.id)??0});persist();clearTimeout(timer);timer=setTimeout(()=>{void enqueue(flush);},180);},
  resume(){paused=false;return enqueue(async()=>{await refresh();await flush();});},
  flush:()=>enqueue(flush),
  stop,
 };
}
