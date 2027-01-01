import type {RoomSnapshot} from "./secureRoomApi";
type RoomReader={readRoom(room:string):Promise<Pick<RoomSnapshot,"role">>};
const denied=(e:unknown)=>typeof e==="object"&&e!==null&&"code" in e&&e.code==="42501";
/** Never replace a known secure room or its invitations with a duplicate. */
export async function resolveSavedRoom(api:RoomReader,original:string,mapped:string|null,secureRoom:boolean):Promise<string|null>{
 const room=mapped||original;
 try{
  const snapshot=await api.readRoom(room);
  if(snapshot.role!=="owner")throw new Error("Saved room owner required");
  return room;
 }catch(error){
  if(mapped||secureRoom||!denied(error))throw error;
  // Unmarked historical drafts may require a NEW private copy; caller must ask first.
  return null;
 }
}
