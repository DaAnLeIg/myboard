// Staging-only adapter for the server-authorized room API.
// Do not wire into production until RLS, media and migration gates pass.
import type { SupabaseClient } from "@supabase/supabase-js";
export type SecureRoomRole = "owner" | "editor" | "viewer";
export type SecureGuestRole = Exclude<SecureRoomRole, "owner">;
export type SecureLayer = "img" | "text" | "draw";
export type RoomObject = { id:string; layer:SecureLayer; payload:Record<string,unknown>|null; revision:number; deleted:boolean };
export type RoomSnapshot = { role:SecureRoomRole; objects:RoomObject[]; inviteId?:string };
export type RoomInvite = { guestName?:string; guestNumber?:number; inviteId:string; role:SecureGuestRole; joined:boolean; revokedAt:string|null; createdAt:string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenPattern = /^[0-9a-f]{64}$/i;
const validId = (value:unknown):value is string => typeof value==="string" && uuid.test(value);
const guestRole = (value:unknown):value is SecureGuestRole => value==="editor"||value==="viewer";
const role = (value:unknown):value is SecureRoomRole => value==="owner"||guestRole(value);
const layer = (value:unknown):value is SecureLayer => value==="img"||value==="draw"||value==="text";
function record(value:unknown):Record<string,unknown> {
  if(!value||typeof value!=="object"||Array.isArray(value)) throw new Error("Invalid room response");
  return value as Record<string,unknown>;
}
function id(value:string) { if(!validId(value))throw new Error("Invalid room/object ID"); return value; }
function revision(value:unknown):value is number {return typeof value==="number"&&Number.isSafeInteger(value)&&value>0;}
export function buildSecureInviteUrl(origin:string,room:string,token:string):string{
  if(!tokenPattern.test(token))throw new Error("Invalid invitation");
  const url=new URL("/room/"+id(room),origin);
  if(url.protocol!=="https:"&&!(url.protocol==="http:"&&["localhost","127.0.0.1"].includes(url.hostname)))throw new Error("HTTPS required");
  // URL fragment is not transmitted in HTTP requests or Referer.
  url.hash=new URLSearchParams({inviteToken:token}).toString();
  return url.toString();
}
export function takeSecureInviteToken(url:URL):string|null{
  const token=new URLSearchParams(url.hash.slice(1)).get("inviteToken");
  return token&&tokenPattern.test(token)?token:null;
}
export const SECURE_MEDIA_BUCKET = "myboard-room-media";
const imageMimeExtensions: Record<string,string> = {
  "image/png":"png", "image/jpeg":"jpg", "image/webp":"webp", "image/gif":"gif"
};
/** Parse only secure entry routes. The caller must immediately replace the
 * current URL with cleanUrl, before requests/analytics, and never persist token.
 * Query-string role claims and legacy drawing IDs confer no access. */
export function parseSecureRoomEntry(url:URL) {
  const deep = /^\/room\/([^/]+)$/.exec(url.pathname);
  if (!deep && url.pathname !== "/") throw new Error("Invalid room route");
  const room = id(deep?.[1] ?? url.searchParams.get("room") ?? "");
  if (url.searchParams.has("inviteToken")) throw new Error("Invitation must use fragment");
  const values = new URLSearchParams(url.hash.slice(1)).getAll("inviteToken");
  if (values.length > 1 || (values.length === 1 && !tokenPattern.test(values[0]))) {
    throw new Error("Invalid invitation");
  }
  const clean = new URL("/",url.origin);
  clean.searchParams.set("room",room);
  return {room,token:values[0]??null,cleanUrl:clean.pathname+clean.search};
}
export function secureMediaPath(room:string,objectId:string,mime:string):string {
  const extension=Object.prototype.hasOwnProperty.call(imageMimeExtensions,mime)?imageMimeExtensions[mime]:null;
  if (!extension) throw new Error("Unsupported secure image format");
  return id(room).toLowerCase()+"/"+id(objectId).toLowerCase()+"."+extension;
}
function validateMediaPath(room:string,path:string) {
  const prefix=id(room).toLowerCase()+"/";
  if(!path.startsWith(prefix) || !/^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/.test(path.slice(prefix.length))) {
    throw new Error("Invalid secure image path");
  }
  id(path.slice(prefix.length).split(".")[0]);
  return path;
}
export function createSecureRoomApi(client:SupabaseClient) {
  let inFlight:Promise<void>|null=null;
  async function ensureSession(){
    if(!inFlight){
      inFlight=(async()=>{
        const {data,error}=await client.auth.getSession();
        if(error)throw error;
        if(data.session)return;
        const signIn=await client.auth.signInAnonymously();
        if(signIn.error||!signIn.data.session)throw signIn.error??new Error("Session unavailable");
      })().finally(()=>{inFlight=null;});
    }
    return inFlight;
  }
  async function rpc(name:string,args:Record<string,unknown>={}):Promise<unknown>{
    await ensureSession();
    const {data,error}=await client.rpc(name,args);
    if(error)throw error;
    return data;
  }
  return {
    async workroom(room:string,action:string,data:Record<string,unknown>={}):Promise<unknown>{
      return rpc("mb_workroom",{p_room:id(room),p_action:action,p_data:data});
    },
    /** Read actual user-specific bytes through RLS. Never return public or
     * signed URLs; callers may use a short-lived object URL and revoke it. */
    async downloadMedia(room:string,path:string):Promise<Blob>{
      const cleanPath=validateMediaPath(room,path);
      await ensureSession();
      const {data,error}=await client.storage.from(SECURE_MEDIA_BUCKET).download(cleanPath);
      if(error)throw error;
      if(!data)throw new Error("Secure image unavailable");
      return data;
    },
    async uploadMedia(room:string,blob:Blob){
      if(!blob.size||blob.size>10*1024*1024)throw new Error("Invalid secure image size");
      const path=secureMediaPath(room,crypto.randomUUID(),blob.type);
      await ensureSession();
      const {error}=await client.storage.from(SECURE_MEDIA_BUCKET)
        .upload(path,blob,{contentType:blob.type,upsert:false,cacheControl:"0"});
      if(error)throw error;
      return path;
    },
    async createRoom(){
      const value=await rpc("mb_create_room");
      if(!validId(value))throw new Error("Invalid room ID");
      return value;
    },
    async makeInvite(room:string,requestedRole:SecureGuestRole,named=false){
      if(!guestRole(requestedRole))throw new Error("Invalid role");
      const v=record(await rpc(named?"mb_make_named_invite":"mb_make_invite",{p_room:id(room),p_role:requestedRole}));
      if(!validId(v.inviteId)||typeof v.token!=="string"||!tokenPattern.test(v.token))throw new Error("Invalid invitation response");
      return {inviteId:v.inviteId,token:v.token};
    },
    async joinRoom(room:string,token:string){
      if(!tokenPattern.test(token))throw new Error("Invalid invitation");
      const v=await rpc("mb_join_room",{p_room:id(room),p_token:token});
      if(!role(v))throw new Error("Invalid server role");
      return v;
    },
    async readRoom(room:string):Promise<RoomSnapshot>{
      const v=record(await rpc("mb_read_room",{p_room:id(room)}));
      if(!role(v.role)||!Array.isArray(v.objects))throw new Error("Invalid room snapshot");
      const objects=v.objects.map((raw):RoomObject=>{
        const o=record(raw);
        if(!validId(o.id)||!layer(o.layer)||!revision(o.revision)||typeof o.deleted!=="boolean")throw new Error("Invalid object response");
        if(o.deleted&&o.payload!==null)throw new Error("Invalid deleted object");
        return {id:o.id,layer:o.layer,revision:o.revision,deleted:o.deleted,payload:o.deleted?null:record(o.payload)};
      });
      return {role:v.role,objects,...(validId(v.inviteId)?{inviteId:v.inviteId}:{})};
    },
    async guestLabel(room:string,name:string|null){
      const row=record(await rpc("mb_guest_label",{p_room:id(room),p_name:name}));
      return {guestName:typeof row.guestName==="string"?row.guestName:undefined,guestNumber:typeof row.guestNumber==="number"?row.guestNumber:undefined};
    },
    async listInvites(room:string):Promise<RoomInvite[]>{
      const v=await rpc("mb_list_invites",{p_room:id(room)});
      if(!Array.isArray(v))throw new Error("Invalid invitations response");
      return v.map(raw=>{
        const i=record(raw);
        if(!validId(i.inviteId)||!guestRole(i.role)||typeof i.joined!=="boolean"||typeof i.createdAt!=="string"||(i.revokedAt!==null&&typeof i.revokedAt!=="string"))throw new Error("Invalid invitation record");
        return {guestName:typeof i.guestName==="string"?i.guestName:undefined,guestNumber:typeof i.guestNumber==="number"?i.guestNumber:undefined,inviteId:i.inviteId,role:i.role,joined:i.joined,createdAt:i.createdAt,revokedAt:i.revokedAt as string|null};
      });
    },
    async manageInvite(room:string,invite:string,action:SecureGuestRole|"revoke"){
      if(action!=="revoke"&&!guestRole(action))throw new Error("Invalid action");
      const v=await rpc("mb_manage_invite",{p_room:id(room),p_invite:id(invite),p_action:action});
      if(v!==true)throw new Error("Invitation was not changed");
    },
    async writeObject(room:string,object:{id:string;layer:SecureLayer;payload:Record<string,unknown>|null;base:number;deleted:boolean}){
      if(!layer(object.layer)||!Number.isSafeInteger(object.base)||object.base<0||typeof object.deleted!=="boolean")throw new Error("Invalid object mutation");
      if(!object.deleted)record(object.payload);
      const v=await rpc("mb_write_object",{p_room:id(room),p_id:id(object.id),p_layer:object.layer,p_payload:object.deleted?null:object.payload,p_base:object.base,p_delete:object.deleted});
      if(!revision(v)||v<=object.base)throw new Error("Invalid server revision");
      return v;
    }
  };
}
