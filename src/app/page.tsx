"use client";

import { Suspense, useEffect, useState } from "react";
import { newOwnedRoom,getRoomRole,rememberOwnedRoom,parseGuestRole,ROOM_ACCESS_PARAM,type RoomRole } from "../../utils/roomAccess";
import { INVITE_PARAM,parseInviteId } from "../../utils/invitationPresence";
import { getDrawingById } from "../../utils/drawingsApi";
import { useSearchParams, useRouter } from "next/navigation";
import Canvas from "../../components/Canvas";
import { LoadingPage } from "../../components/LoadingPage";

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

export default function Home() {
  return (
    <Suspense fallback={<LoadingPage />}>
      <HomeContent />
    </Suspense>
  );
}
