"use client";

import { Suspense, useEffect } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Canvas from "../../components/Canvas";
import { LoadingPage } from "../../components/LoadingPage";

function HomeContent() {
  const searchParams = useSearchParams();
  const selectedDrawingId = searchParams.get("id") ?? searchParams.get("drawing");
  const room = searchParams.get("room") ?? "";
  const router = useRouter();
  useEffect(() => {
    if (room) return;
    const query = new URLSearchParams(searchParams.toString());
    query.set("room", crypto.randomUUID());
    router.replace(`/?${query.toString()}`);
  }, [room, router, searchParams]);
  if (!room) return <LoadingPage />;
  return <Canvas key={`${selectedDrawingId ?? ""}:${room}`} selectedDrawingId={selectedDrawingId} />;
}

export default function Home() {
  return (
    <Suspense fallback={<LoadingPage />}>
      <HomeContent />
    </Suspense>
  );
}
