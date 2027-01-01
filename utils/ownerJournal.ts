import type {createSecureRoomApi} from "./secureRoomApi";
type Mutation=Parameters<ReturnType<typeof createSecureRoomApi>["writeObject"]>[1];
/** Synchronous owner-only journal: an object is removed only after a server acknowledgement.
 * No source image bytes or credentials are stored here. */
export function ownerJournal(room:string,storage:Pick<Storage,"getItem"|"setItem"|"removeItem">){
 const key="myboard.owner-pending.v1:"+room;
 return {
  load():Mutation[]{const raw=storage.getItem(key);if(!raw)return [];const items:unknown=JSON.parse(raw);if(!Array.isArray(items))throw Error("Invalid recovery journal");return items as Mutation[];},
  save(items:Mutation[]){if(items.length)storage.setItem(key,JSON.stringify(items));else storage.removeItem(key);}
 };
}
