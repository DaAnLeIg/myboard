import {describe,it,expect} from "vitest";
import {normalizePresence,connectedInviteIds,markJoined,invitationStatus,readInvitations,writeInvitations,type Invitation} from "../utils/invitationPresence";
import {buildInviteUrl} from "../utils/roomAccess";
const id="c85d8003-27bf-4a0d-9ad7-97bccd9dcbb1",other="c85d8003-27bf-4a0d-9ad7-97bccd9dcbb2";
const invitation:Invitation={id,name:"QA",role:"editor",createdAt:10};
describe("invitation presence",()=>{
 it("marks only the actual connected invitation green and keeps offline history",()=>{
  const raw={key:[{clientId:"guest",name:"Guest",role:"editor",inviteId:id,at:"now"},{clientId:"guest",name:"Guest",role:"editor",inviteId:id,at:"now"}],owner:[{clientId:"owner",role:"owner",inviteId:other}]};
  const members=normalizePresence(raw),online=connectedInviteIds(members);
  expect(members).toHaveLength(2);
  expect(invitationStatus(invitation,new Set())).toBe("pending");
  expect(invitationStatus(invitation,online)).toBe("online");
  expect(online.has(other)).toBe(false);
  const records=markJoined([invitation],members,20);
  expect(records[0].joinedAt).toBe(20);
  expect(invitationStatus(records[0],new Set())).toBe("offline");
  expect(markJoined(records,members,30)[0].joinedAt).toBe(20);
 });
 it("stores lists per room and creates unique link identifiers without names",()=>{
  const map=new Map<string,string>(),storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);}};
  writeInvitations("one",[invitation],storage);
  expect(readInvitations("one",storage)).toEqual([invitation]);
  expect(readInvitations("two",storage)).toEqual([]);
  const url=new URL(buildInviteUrl("https://example.com","one","editor",id));
  expect(url.searchParams.get("invite")).toBe(id);expect(url.searchParams.get("access")).toBe("editor");expect(url.href).not.toContain("QA");
 });
});
