"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { FolderOpen, Loader2, RefreshCw, Share2, Trash2, X } from "lucide-react";
import { listLocalDrafts, getLocalCanvasSnapshot, putLocalCanvasSnapshot, type LocalDraftInfo } from "../utils/localCanvasStore";
import { db, upsertProjectLocal } from "../lib/db";
import { restoreDeviceBoard } from "../utils/secureBoardRestore";
import { createSecureRoomApi } from "../utils/secureRoomApi";
import { supabase } from "../utils/supabaseClient";
const secureEnabled=process.env.NEXT_PUBLIC_MYBOARD_SECURE_ROOMS==="1";
const secureApi=createSecureRoomApi(supabase);
import { useLocale } from "../contexts/LocaleContext";
import { useAppearance } from "../contexts/AppearanceContext";
import { getBoardTheme } from "../lib/boardTheme";
import { type DrawingRow, deleteDrawingById, listDrawings } from "../utils/drawingsApi";
import { useLibraryModal } from "../contexts/LibraryModalContext";
import { useSavedWorksRefresh } from "../contexts/SavedWorksRefreshContext";
import { cn } from "../utils/cn";
import { rememberOwnedRoom,newOwnedRoom,buildInviteUrl } from "../utils/roomAccess";

export default function LibraryModal() {
  const { t, localeBcp47 } = useLocale();
  const { appearance } = useAppearance();
  const { dark, ivory, light } = getBoardTheme(appearance);
  const { isOpen, close } = useLibraryModal();
  const { register, registerCreated } = useSavedWorksRefresh();
  const [drafts, setDrafts] = useState<(LocalDraftInfo & { name: string })[]>([]);
  const titleId = useId();
  const [rows, setRows] = useState<DrawingRow[]>([]);
  const [search, setSearch] = useState("");
  const filteredRows = rows.filter(row => row.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadDrawings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const local = await listLocalDrafts();
      const names = await db.projects.bulkGet(local.map(row => row.id));
      setDrafts(local.map((row, i) => ({ ...row, name: row.savedName || names[i]?.name || t("library.localDraft") })));
    } catch (e) { console.warn("Local draft listing failed", e); }
    try {
      if(secureEnabled){setRows([]);return;}
      const data = await listDrawings();
      setRows(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("library.loadErrDef"));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (isOpen) {
      void loadDrawings();
    }
  }, [isOpen, loadDrawings]);

  useEffect(() => {
    register(() => {
      void loadDrawings();
    });
    return () => register(null);
  }, [loadDrawings, register]);

  useEffect(() => {
    registerCreated((row) => {
      setRows((prev) => {
        const withoutSame = prev.filter((x) => x.id !== row.id);
        return [row, ...withoutSame];
      });
    });
    return () => registerCreated(null);
  }, [registerCreated]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, close]);

  const openDeviceDraft=async(d:LocalDraftInfo & {name:string})=>{
    const original=d.id.slice(6);
    if(!secureEnabled){rememberOwnedRoom(original);window.location.assign(`/?room=${encodeURIComponent(original)}`);return;}
    setLoading(true);setError(null);
    try{
      const mappingKey="myboard.private-copy.v1:"+original;
      const mapped=localStorage.getItem(mappingKey);
      for(const candidate of [mapped,original]){
        if(!candidate)continue;
        try{const current=await secureApi.readRoom(candidate);if(current.role==="owner"){window.location.assign(`/?room=${encodeURIComponent(candidate)}`);return;}}
        catch(e){if(typeof e!=="object"||e===null||!("code" in e)||e.code!=="42501")throw e;}
      }
      const local=await getLocalCanvasSnapshot(d.id);if(!local)throw Error("Device copy unavailable");
      const result=await restoreDeviceBoard(secureApi,d.name,local.snapshot);
      const id="draft:"+result.room;
      await putLocalCanvasSnapshot(id,result.snapshot,false,result.name);
      await upsertProjectLocal({id,name:result.name,updated_at:result.snapshot.savedAt});
      localStorage.setItem(mappingKey,result.room);
      window.location.assign(`/?room=${result.room}`);
    }catch(e){console.warn("Private device restore failed",e);setError(t("library.loadErrDef"));}
    finally{setLoading(false);}
  };

  const openOnBoard = (row: DrawingRow) => {
    close();
    const room=row.room_id||newOwnedRoom();rememberOwnedRoom(room);
    window.location.assign(`/?id=${encodeURIComponent(row.id)}&room=${encodeURIComponent(room)}`);
  };

  const shareDrawingLink = async (row: DrawingRow) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    if(!row.room_id){openOnBoard(row);return;}
    const url=buildInviteUrl(origin,row.room_id,"editor");
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({
          title: t("lib.shareSystemTitle"),
          text: t("lib.shareWork"),
          url,
        });
        return;
      }
    } catch (e) {
      const name = e instanceof DOMException ? e.name : (e as Error)?.name;
      if (name === "AbortError") {
        return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt(t("lib.promptLink"), url);
    }
  };

  const onDelete = async (row: DrawingRow) => {
    const label = row.name || t("library.unnamed");
    if (!window.confirm(t("library.deleteConfirm", { name: label }))) {
      return;
    }
    const rowId = row.id;
    if (typeof rowId !== "string" || !rowId.trim()) {
      console.error("Ожидалась строка (UUID) в row.id, получено:", rowId);
      return;
    }
    setDeletingId(rowId);
    try {
      console.log("Удаляю ID:", rowId);
      await deleteDrawingById(rowId);
      setRows((list) => list.filter((r) => r.id !== rowId));
    } catch (e) {
      console.warn("Удаление работы:", e);
    } finally {
      setDeletingId(null);
    }
  };

  if (!isOpen) {
    return null;
  }

  /** Поверхности в духе `innerGroup` / share-диалога `StudioConsole`. */
  const modalShellClass = cn(
    "relative z-[1] flex max-h-[min(90vh,760px)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border shadow-2xl",
    dark && "border-zinc-600/80 bg-zinc-900 shadow-black/40",
    ivory && "border-stone-400/80 bg-[#f4efe4] shadow-stone-900/20",
    light && "border-zinc-200/90 bg-white/98 shadow-zinc-900/10",
  );

  const cardClass = cn(
    "group flex min-h-[7.5rem] flex-col rounded-xl border p-3 shadow-sm transition-shadow hover:shadow-md",
    dark && "border-zinc-600/80 bg-zinc-800/90 ring-1 ring-white/5",
    ivory && "border-stone-400/70 bg-[#ebe6d8] ring-1 ring-stone-500/20 shadow-stone-900/5",
    light && "border-zinc-200/80 bg-zinc-50/95 ring-1 ring-zinc-200/50",
  );

  const previewHolderClass = cn(
    "mb-2 h-28 w-full overflow-hidden rounded-lg",
    dark && "bg-zinc-900",
    ivory && "bg-[#d5cebc]/80 ring-1 ring-inset ring-stone-400/30",
    light && "bg-zinc-100 ring-1 ring-inset ring-zinc-200/50",
  );

  const iconBtnClass =
    "inline-flex h-8 w-8 items-center justify-center rounded-md border-0 p-0 transition outline-none";
  const rowActionBtn = cn(
    iconBtnClass,
    dark && "text-zinc-200 hover:bg-zinc-700/90",
    ivory && "text-stone-800 hover:bg-[#cec6b0]/90",
    light && "text-zinc-800 hover:bg-zinc-200/80",
  );

  const deleteBtnClass = cn(
    iconBtnClass,
    "text-red-500 disabled:cursor-not-allowed disabled:opacity-50",
    dark && "hover:bg-red-950/50 hover:text-red-400",
    ivory && "hover:bg-red-100/90 hover:text-red-800",
    light && "hover:bg-red-50 hover:text-red-600",
  );

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <button
        type="button"
        className="absolute inset-0 cursor-default bg-black/40 backdrop-blur-[2px]"
        onClick={close}
        tabIndex={-1}
        aria-label={t("library.closeBg")}
      />
      <div
        className={modalShellClass}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={close}
          className={cn(
            "absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full transition",
            dark && "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100",
            ivory && "text-stone-500 hover:bg-[#ddd8c8] hover:text-stone-900",
            light && "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900",
          )}
          title={t("dialog.close")}
          aria-label={t("dialog.close")}
        >
          <X className="h-4 w-4" strokeWidth={1.75} aria-hidden />
        </button>
        <div
          className={cn(
            "shrink-0 border-b px-5 pb-5 pr-32 pt-6 sm:pr-40",
            dark && "border-zinc-700",
            ivory && "border-stone-300/80",
            light && "border-zinc-200/90",
          )}
        >
          <h2
            id={titleId}
            className={cn(
              "text-2xl font-bold tracking-tight sm:text-3xl",
              dark && "text-zinc-100",
              ivory && "text-stone-900",
              light && "text-zinc-900",
            )}
          >
            {t("library.title")}
          </h2>
          <p
            className={cn(
              "mt-1 text-sm",
              dark && "text-zinc-400",
              ivory && "text-stone-600",
              light && "text-zinc-500",
            )}
          >
            {t("library.sub")}
          </p>
        </div>
        <div className="absolute right-14 top-3 z-10">
          <button
            type="button"
            onClick={() => void loadDrawings()}
            className={cn(
              "inline-flex h-9 w-9 items-center justify-center rounded-full transition",
              dark && "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200",
              ivory && "text-stone-600 hover:bg-[#ddd8c8] hover:text-stone-900",
              light && "text-zinc-500 hover:bg-zinc-200/80 hover:text-zinc-900",
            )}
            title={t("library.refresh")}
            aria-label={t("library.refreshAria")}
          >
            <RefreshCw className="h-4 w-4" strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {(rows.length > 0 || drafts.length > 0) && <input type="search" value={search} onChange={e => setSearch(e.target.value)}
            placeholder={t("library.search")} aria-label={t("library.search")}
            className="mb-3 w-full rounded-lg border border-current/20 bg-transparent px-3 py-2 text-sm" />}
          {drafts.length > 0 && (
            <div className="mb-4">
              <h3 className="mb-2 text-sm font-medium">{t("library.deviceWorks")}</h3>
              <ul className="grid gap-2 sm:grid-cols-2">
                {drafts.filter(d => d.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())).map(d => (
                  <li key={d.id} className={cn(cardClass, "min-h-0")}>
                    <p className="truncate text-sm font-medium">{d.name}</p>
                    <p className="text-xs opacity-70">{t(d.savedName?"library.savedOnDevice":"library.localDraft")}</p>
                    <p className="text-xs opacity-70">{new Date(d.updatedAt).toLocaleString(localeBcp47)}</p>
                    <button type="button" className={rowActionBtn + " ms-auto"}
                      aria-label={t("library.openAria", { name: d.name })}
                      disabled={loading} onClick={() => void openDeviceDraft(d)}>
                      <FolderOpen className="h-4 w-4" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {loading ? (
            <div
              className={cn(
                "flex items-center gap-2 py-2",
                dark && "text-zinc-500",
                ivory && "text-stone-600",
                light && "text-zinc-400",
              )}
              aria-busy="true"
              aria-live="polite"
            >
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden />
              <span className="sr-only">{t("library.loadList")}</span>
            </div>
          ) : error ? (
            <p
              className={cn(
                "text-sm",
                dark && "text-red-400",
                ivory && "text-red-800",
                light && "text-red-600/90",
              )}
            >
              {t("library.loadErr")}: {error}
            </p>
          ) : filteredRows.length === 0 ? (
            <p
              className={cn(
                "text-sm",
                dark && "text-zinc-500",
                ivory && "text-stone-600",
                light && "text-zinc-500",
              )}
            >
              {drafts.length === 0 ? t("library.empty") : t("library.noCloudWorks")}
            </p>
          ) : (
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredRows.map((row) => {
                const busy = deletingId === row.id;
                return (
                  <li
                    key={row.id}
                    className={cardClass}
                    title={row.id}
                  >
                    <div className={previewHolderClass}>
                      {row.preview_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={row.preview_url}
                          alt={row.name || t("library.preview")}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <div
                          className={cn(
                            "flex h-full w-full items-center justify-center text-xs",
                            dark && "text-zinc-500",
                            ivory && "text-stone-500",
                            light && "text-zinc-500",
                          )}
                        >
                          {t("library.noPreview")}
                        </div>
                      )}
                    </div>
                    <h3
                      className={cn(
                        "line-clamp-2 min-h-0 text-sm font-bold leading-snug",
                        dark && "text-zinc-100",
                        ivory && "text-stone-900",
                        light && "text-zinc-900",
                      )}
                    >
                      {row.name || t("library.unnamed")}
                    </h3>
                    <div className="mt-auto w-full pt-4">
                      <p
                        className={cn(
                          "text-xs leading-relaxed",
                          dark && "text-zinc-500",
                          ivory && "text-stone-600",
                          light && "text-zinc-500",
                        )}
                      >
                        {row.created_at
                          ? new Date(row.created_at).toLocaleString(localeBcp47, {
                              dateStyle: "medium",
                              timeStyle: "short",
                            })
                          : "—"}
                      </p>
                      <div className="mt-2 flex justify-end gap-0.5">
                        <button
                          type="button"
                          onClick={() => openOnBoard(row)}
                          className={rowActionBtn}
                          title={t("library.open")}
                          aria-label={t("library.openAria", {
                            name: row.name || t("library.unnamed"),
                          })}
                          disabled={busy}
                        >
                          <FolderOpen className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                        </button>
                        <button
                          type="button"
                          onClick={() => void shareDrawingLink(row)}
                          className={rowActionBtn}
                          title={t("library.share")}
                          aria-label={t("library.shareAria", { name: row.name || t("library.unnamed") })}
                          disabled={busy}
                        >
                          <Share2 className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDelete(row)}
                          disabled={busy}
                          className={deleteBtnClass}
                          title={t("library.delete")}
                          aria-label={t("library.deleteAria", { name: row.name || t("library.unnamed") })}
                        >
                          {busy ? (
                            <Loader2
                              className={cn(
                                "h-4 w-4 shrink-0 animate-spin",
                                dark && "text-zinc-500",
                                ivory && "text-stone-500",
                                light && "text-zinc-500",
                              )}
                              strokeWidth={1.75}
                              aria-hidden
                            />
                          ) : (
                            <Trash2 className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                          )}
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
