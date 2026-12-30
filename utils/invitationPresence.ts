import type {GuestRole,RoomRole} from "./roomAccess";
export const INVITE_PARAM="invite";
export type Invitation={id:string;name:string;role:GuestRole;createdAt:number;joinedAt?:number};
export type RoomPresence={clientId:string;name:string;role?:RoomRole;inviteId?:string;at:string};
export function parseInviteId(value:unknown):string|undefined{
  return typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)?value.toLowerCase():undefined;
}
const key=(room:string)=>"myboard.invites.v1:"+room;
export function readInvitations(room:string,storage:Pick<Storage,"getItem">):Invitation[]{
  try{
    const data:unknown=JSON.parse(storage.getItem(key(room))??"[]");
    if(!Array.isArray(data))return [];
    return data.filter((r):r is Invitation=>!!r&&typeof r==="object"&&!!parseInviteId(r.id)&&typeof r.name==="string"&&r.name.length<=80&&(r.role==="viewer"||r.role==="editor")&&typeof r.createdAt==="number"&&Number.isFinite(r.createdAt));
  }catch{return [];}
}
export function writeInvitations(room:string,records:Invitation[],storage:Pick<Storage,"setItem">):void{
  storage.setItem(key(room),JSON.stringify(records));
}
export function connectedInviteIds(presence:RoomPresence[]):Set<string>{
  return new Set(presence.filter(p=>p.role!=="owner").flatMap(p=>{const id=parseInviteId(p.inviteId);return id?[id]:[];}));
}
export function markJoined(records:Invitation[],presence:RoomPresence[],now=Date.now()):Invitation[]{
  const online=connectedInviteIds(presence);
  return records.map(r=>online.has(r.id)&&!r.joinedAt?{...r,joinedAt:now}:r);
}
export function invitationStatus(record:Invitation,online:Set<string>):"online"|"offline"|"pending"{
  return online.has(record.id)?"online":record.joinedAt?"offline":"pending";
}
export function normalizePresence(state:Record<string,unknown[]>):RoomPresence[]{
  const byClient=new Map<string,RoomPresence>();
  for(const raw of Object.values(state).flat()){
    if(!raw||typeof raw!=="object")continue;
    const p=raw as Record<string,unknown>;
    if(typeof p.clientId!=="string"||!p.clientId||p.clientId.length>128)continue;
    const role=p.role==="owner"||p.role==="viewer"||p.role==="editor"?p.role:undefined;
    byClient.set(p.clientId,{clientId:p.clientId,name:typeof p.name==="string"?p.name.slice(0,80):"",role,inviteId:parseInviteId(p.inviteId),at:typeof p.at==="string"?p.at:""});
  }
  return [...byClient.values()];
}
