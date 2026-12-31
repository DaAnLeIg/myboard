"use client";

import { Suspense, useEffect, useMemo } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { LoadingPage } from "../../../../components/LoadingPage";
import { useLocale } from "../../../../contexts/LocaleContext";
import { INVITE_PARAM,parseInviteId } from "../../../../utils/invitationPresence";
import { parseGuestRole, ROOM_ACCESS_PARAM } from "../../../../utils/roomAccess";
import { parseSecureRoomEntry } from "../../../../utils/secureRoomApi";
const secureEnabled=process.env.NEXT_PUBLIC_MYBOARD_SECURE_ROOMS==="1";

function RoomDeepLink() {
  const {t}=useLocale();
  const params = useParams<{ id: string }>();
  const roomId = typeof params?.id === "string" ? params.id : "";
  const router = useRouter();
  const searchParams = useSearchParams();
  const drawingId = searchParams.get("id") ?? searchParams.get("drawing");
  const access=parseGuestRole(searchParams.get(ROOM_ACCESS_PARAM));
  const inviteId=parseInviteId(searchParams.get(INVITE_PARAM));
  const webUrl = useMemo(() => {
    if (!roomId) return "/";
    const q = new URLSearchParams({ room: roomId });
    if(access){q.set(ROOM_ACCESS_PARAM,access);if(inviteId)q.set(INVITE_PARAM,inviteId);}
    else if(drawingId)q.set("id",drawingId);
    return `/?${q.toString()}`;
  }, [drawingId, roomId, access,inviteId]);

  useEffect(() => {
    if(secureEnabled){
      try{
        const entry=parseSecureRoomEntry(new URL(window.location.href));
        window.location.replace(entry.cleanUrl+(entry.token?"#"+new URLSearchParams({inviteToken:entry.token}).toString():""));
      }catch{window.location.replace("/");}
      return;
    }
    router.replace(webUrl);
  }, [router, webUrl]);

  if(secureEnabled)return <LoadingPage/>;
  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-100 px-5">
      <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-zinc-900">MyBoard</h1>
        <p className="mt-2 text-sm text-zinc-600">{t("room.opening")}</p>
        <a
          href={webUrl}
          className="mt-4 inline-flex rounded-lg border border-zinc-300 bg-zinc-50 px-4 py-2 text-sm font-medium text-zinc-900 hover:bg-zinc-100"
        >
          {t("room.open")}
        </a>
      </div>
    </main>
  );
}

export default function RoomDeepLinkPage() {
  return <Suspense fallback={<LoadingPage />}><RoomDeepLink /></Suspense>;
}
