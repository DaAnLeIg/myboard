/** Local role state for the legacy public-broadcast preview.
 * These client flags are not server authorization. Never expose owner tokens or drawing IDs in invitations.
 */
export type GuestRole="viewer"|"editor";
export type RoomRole="owner"|GuestRole;
export const ROOM_ACCESS_PARAM="access";
const prefix="myboard.room-role.v1:";
export function parseGuestRole(value:string|null|undefined):GuestRole|null{
  return value==="viewer"||value==="editor"?value:null;
}
export function roleForRoom(room:string,access:string|null,storage:Pick<Storage,"getItem"|"setItem">):RoomRole{
  const key=prefix+room;
  const previous=storage.getItem(key);
  if(previous==="owner")return "owner";
  const role=parseGuestRole(access)??parseGuestRole(previous)??"editor";
  storage.setItem(key,role);
  return role;
}
export function rememberOwnedRoom(room:string){
  if(typeof window==="undefined"||!room)return;
  try{localStorage.setItem(prefix+room,"owner");}catch{/* Storage unavailable */}
}
export function newOwnedRoom(){
  const room=crypto.randomUUID();
  rememberOwnedRoom(room);
  return room;
}
export function getRoomRole(room:string,access:string|null):RoomRole{
  if(typeof window==="undefined")return "viewer";
  try{return roleForRoom(room,access,localStorage);}catch{return parseGuestRole(access)??"viewer";}
}
export function buildInviteUrl(origin:string,room:string,role:GuestRole,inviteId?:string):string{
  const url=new URL("/room/"+encodeURIComponent(room),origin);
  url.searchParams.set(ROOM_ACCESS_PARAM,role);
  if(inviteId)url.searchParams.set("invite",inviteId);
  return url.toString();
}
