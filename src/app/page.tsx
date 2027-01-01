"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { newOwnedRoom,getRoomRole,rememberOwnedRoom,parseGuestRole,ROOM_ACCESS_PARAM,type RoomRole } from "../../utils/roomAccess";
import { INVITE_PARAM,parseInviteId } from "../../utils/invitationPresence";
import { getDrawingById } from "../../utils/drawingsApi";
import { useSearchParams, useRouter } from "next/navigation";
import Canvas from "../../components/Canvas";
import { LoadingPage } from "../../components/LoadingPage";
import { createSecureRoomApi,parseSecureRoomEntry } from "../../utils/secureRoomApi";
import { supabase } from "../../utils/supabaseClient";
const secureEnabled=process.env.NEXT_PUBLIC_MYBOARD_SECURE_ROOMS==="1";
const secureApi=createSecureRoomApi(supabase);

function HomeContent() {
  const searchParams = useSearchParams();
  const selectedDrawingId = searchParams.get("id") ?? searchParams.get("drawing");
  const room = searchParams.get("room") ?? "";
  const router = useRouter();
  const access=searchParams.get(ROOM_ACCESS_PARAM);
  const inviteId=parseInviteId(searchParams.get(INVITE_PARAM));
  const [resolved,setResolved]=useState<{key:string;role:RoomRole}|null>(null);
  const accessKey=room+":"+String(access)+":"+String(selectedDrawingId)+":"+String(inviteId);
  useEffect(() => {
    if (room) return;
    const query = new URLSearchParams(searchParams.toString());
    query.set("room", newOwnedRoom());
    query.delete(ROOM_ACCESS_PARAM);
    query.delete(INVITE_PARAM);
    router.replace(`/?${query.toString()}`);
  }, [room, router, searchParams]);
  useEffect(()=>{
    if(!room)return;
    let cancelled=false;
    const resolve=async()=>{
      let role=getRoomRole(room,access);
      // Legacy owner bookmarks may predate the local role marker. Only restore
      // ownership from a successful owner-scoped read, never from an invite.
      if(role!=="owner"&&!parseGuestRole(access)&&selectedDrawingId){
        try{const row=await getDrawingById(selectedDrawingId);if(row&&row.room_id===room){rememberOwnedRoom(room);role="owner";}}catch{/* not the owner */}
      }
      if(!cancelled)setResolved({key:accessKey,role});
    };
    void resolve();return()=>{cancelled=true;};
  },[room,access,selectedDrawingId,accessKey]);
  if(!room||resolved?.key!==accessKey)return <LoadingPage/>;
  const ownId=resolved.role==="owner"?selectedDrawingId:null;
  return <Canvas key={`${ownId??""}:${room}:${resolved.role}:${inviteId??""}`} selectedDrawingId={ownId} roomRole={resolved.role} inviteId={resolved.role==="owner"?undefined:inviteId} />;
}

function SecureHomeContent(){
  const search=useSearchParams(), router=useRouter(), room=search.get("room")??"";
  const [resolved,setResolved]=useState<{room:string;role:RoomRole;inviteId?:string}|null>(null);
  const [error,setError]=useState(false);
  const entry=useRef<{room:string;promise:Promise<{room:string;role:RoomRole;inviteId?:string}>}|null>(null);
  const create=useRef<Promise<string>|null>(null);
  useEffect(()=>{
    let active=true;setError(false);
    if(!room){
      if(!create.current)create.current=secureApi.createRoom();
      void create.current.then(id=>{if(active)router.replace("/?room="+id);}).catch(()=>{if(active)setError(true);});
      return()=>{active=false;};
    }
    if(entry.current?.room!==room){
      const promise=(async()=>{
        const parsed=parseSecureRoomEntry(new URL(window.location.href));
        if(parsed.room!==room)throw new Error("Room mismatch");
        // Remove the invitation secret before any further requests or analytics.
        window.history.replaceState(window.history.state,"",parsed.cleanUrl);
        if(parsed.token)await secureApi.joinRoom(room,parsed.token);
        const snapshot=await secureApi.readRoom(room);
        return {room,role:snapshot.role,inviteId:snapshot.inviteId};
      })();
      entry.current={room,promise};
    }
    const check=()=>{void secureApi.readRoom(room).then(snapshot=>{if(active)setResolved({room,role:snapshot.role,inviteId:snapshot.inviteId});}).catch(()=>{if(active){setResolved(null);setError(true);}});};
    const denied=(e:Event)=>{if(active&&(e as CustomEvent).detail===room){setResolved(null);setError(true);}};
    const roleChanged=(e:Event)=>{if(active&&(e as CustomEvent).detail?.room===room)check();};
    entry.current.promise.then(v=>{if(active)setResolved(v);}).catch(()=>{if(active){setResolved(null);setError(true);}});
    window.addEventListener("myboard-room-access-denied",denied);
    window.addEventListener("myboard-room-role-changed",roleChanged);
    return()=>{active=false;window.removeEventListener("myboard-room-access-denied",denied);window.removeEventListener("myboard-room-role-changed",roleChanged);};
  },[room,router]);
  if(error)return <main className="flex min-h-screen items-center justify-center"><div role="alert" className="p-5 text-center">Room access unavailable. <button type="button" className="underline" onClick={()=>window.location.assign("/")}>MyBoard</button></div></main>;
  if(!room||resolved?.room!==room)return <LoadingPage/>;
  return <Canvas key={"secure:"+room+":"+resolved.role} roomRole={resolved.role} inviteId={resolved.inviteId}/>;
}

export default function Home() {
  return (
    <Suspense fallback={<LoadingPage />}>
      {secureEnabled?<SecureHomeContent/>:<HomeContent />}
    </Suspense>
  );
}
