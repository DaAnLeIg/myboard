import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildSecureInviteUrl, takeSecureInviteToken, createSecureRoomApi, parseSecureRoomEntry, secureMediaPath, SECURE_MEDIA_BUCKET } from "../utils/secureRoomApi";
const room="c85d8003-27bf-4a0d-9ad7-97bccd9dcbb1";
const token="a".repeat(64);
function mockClient(session:unknown=null){
 const getSession=vi.fn(async()=>({data:{session},error:null}));
 const signInAnonymously=vi.fn(async()=>({data:{session:{user:{id:room}}},error:null}));
 const rpc=vi.fn(async(_name:string,_args:Record<string,unknown>)=>({data:null as unknown,error:null as unknown}));
 const client={auth:{getSession,signInAnonymously},rpc} as unknown as SupabaseClient;
 return {api:createSecureRoomApi(client),rpc,getSession,signInAnonymously};
}
describe("staged secure room API",()=>{
 it("puts secret in fragment, not query or claimed role",()=>{
  const url=new URL(buildSecureInviteUrl("https://myboard.example",room,token));
  expect(url.search).toBe("");
  expect(takeSecureInviteToken(url)).toBe(token);
  expect(takeSecureInviteToken(new URL("https://myboard.example/?access=owner"))).toBeNull();
  expect(()=>buildSecureInviteUrl("http://myboard.example",room,token)).toThrow();
 });
 it("uses a single anonymous sign-in for concurrent first calls",async()=>{
  const m=mockClient();
  m.rpc.mockResolvedValue({data:room,error:null});
  await expect(Promise.all([m.api.createRoom(),m.api.createRoom()])).resolves.toEqual([room,room]);
  expect(m.signInAnonymously).toHaveBeenCalledTimes(1);
  expect(m.rpc).toHaveBeenCalledTimes(2);
 });
 it("accepts only role returned by server",async()=>{
  const m=mockClient({user:{id:room}});
  m.rpc.mockResolvedValue({data:"viewer",error:null});
  expect(await m.api.joinRoom(room,token)).toBe("viewer");
  expect(m.rpc).toHaveBeenCalledWith("mb_join_room",{p_room:room,p_token:token});
  expect(m.signInAnonymously).not.toHaveBeenCalled();
 });
 it("propagates denied server access without fallback",async()=>{
  const m=mockClient({user:{id:room}});
  m.rpc.mockResolvedValue({data:null,error:{code:"42501",message:"Denied"}});
  await expect(m.api.readRoom(room)).rejects.toMatchObject({code:"42501"});
 });
 it("rejects malformed room snapshots",async()=>{
  const m=mockClient({user:{id:room}});
  m.rpc.mockResolvedValue({data:{role:"administrator",objects:[]},error:null});
  await expect(m.api.readRoom(room)).rejects.toThrow("Invalid room snapshot");
 });
 it("uses server object revisions and tombstones",async()=>{
  const m=mockClient({user:{id:room}});
  m.rpc.mockResolvedValue({data:3,error:null});
  expect(await m.api.writeObject(room,{id:room,layer:"draw",payload:null,base:2,deleted:true})).toBe(3);
  expect(m.rpc).toHaveBeenCalledWith("mb_write_object",{p_room:room,p_id:room,p_layer:"draw",p_payload:null,p_base:2,p_delete:true});
  m.rpc.mockResolvedValue({data:2,error:null});
  await expect(m.api.writeObject(room,{id:room,layer:"draw",payload:{type:"path"},base:2,deleted:false})).rejects.toThrow("Invalid server revision");
 });
 it("does not call network with an invalid token",async()=>{
  const m=mockClient();
  await expect(m.api.joinRoom(room,"fake")).rejects.toThrow("Invalid invitation");
  expect(m.rpc).not.toHaveBeenCalled();
 });
});
describe("secure room entry and private media",()=>{
 it("strips fragment and ignores claimed URL roles before access is resolved",()=>{
  const u=new URL(buildSecureInviteUrl("https://myboard.example",room,token));
  u.searchParams.set("access","owner");
  expect(parseSecureRoomEntry(u)).toEqual({room,token,cleanUrl:"/?room="+room});
  expect(()=>parseSecureRoomEntry(new URL("https://myboard.example/?room="+room+"&inviteToken="+token))).toThrow();
  expect(()=>parseSecureRoomEntry(new URL("https://myboard.example/room/"+room+"#inviteToken=bad"))).toThrow();
 });
 it("accepts only supported private storage formats",()=>{
  expect(secureMediaPath(room,room,"image/png")).toBe(room+"/"+room+".png");
  expect(()=>secureMediaPath(room,room,"image/svg+xml")).toThrow();
  expect(()=>secureMediaPath("../rooms",room,"image/png")).toThrow();
 });
 it("uses only private bucket and propagates server denial",async()=>{
  const blob=new Blob(["image"],{type:"image/png"});
  const upload=vi.fn(async()=>({error:null}));
  const download=vi.fn(async()=>({data:blob,error:null as unknown}));
  const from=vi.fn(()=>({upload,download}));
  const client={auth:{getSession:async()=>({data:{session:{user:{id:room}}},error:null})},storage:{from}} as unknown as SupabaseClient;
  const api=createSecureRoomApi(client);
  const path=await api.uploadMedia(room,blob);
  expect(path).toMatch(new RegExp("^"+room+"/[0-9a-f-]+\\.png$"));
  expect(from).toHaveBeenCalledWith(SECURE_MEDIA_BUCKET);
  expect(upload).toHaveBeenCalledWith(path,blob,{contentType:"image/png",upsert:false,cacheControl:"0"});
  expect(await api.downloadMedia(room,path)).toBe(blob);
  await expect(api.downloadMedia("00000000-0000-4000-8000-000000000002",path)).rejects.toThrow();
  download.mockResolvedValue({data:blob,error:{message:"Forbidden"}});
  await expect(api.downloadMedia(room,path)).rejects.toMatchObject({message:"Forbidden"});
 });
});
