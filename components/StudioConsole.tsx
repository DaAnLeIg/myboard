"use client";

import type { ChangeEvent, RefObject } from "react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CircleAlert,
  Download,
  Eraser,
  FolderOpen,
  Image as ImageIcon,
  List,
  Loader2,
  Pencil,
  Plus,
  Save,
  Share2,
  Trash2,
  Type,
  Undo2,
  X,
  GripHorizontal,
  Move,
  RefreshCw,
} from "lucide-react";
import { useLocale } from "../contexts/LocaleContext";
import { useLibraryModal } from "../contexts/LibraryModalContext";
import { LanguagePicker } from "./LanguagePicker";
import { InviteMenu } from "./InviteMenu";
import type {RoomPresence} from "../utils/invitationPresence";
import {FileActionDialog,DOCUMENT_FILE_FORMATS,FORMAT_LABEL,type DocumentFileFormat} from "./FileActionDialog";
import { checkAppVersion,refreshAppWorker } from "../utils/appVersion";
import { buildInviteUrl,type RoomRole } from "../utils/roomAccess";
import { cn } from "../utils/cn";
import { ROOM_PARAM } from "../hooks/useCollaboration";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { ColorPicker } from "./ui/color-picker";
import { BOARD_OUTER_MAX_CLASS } from "../lib/boardLayout";
import { SHAPES_2D, SHAPES_3D, shapePath, type ShapeTool } from "../utils/shapePath";
import type { BoardChrome } from "../lib/boardTheme";

const ICON = 1.75 as const;
const FLOATING_TOOLS_POS_KEY = "myboard_floating_tools_v1";

/** Высота фиксированной консоли (одна строка на десктопе). */
export const STUDIO_CONSOLE_HEIGHT_PX = 56;
/**
 * Отступ под моб. шапку: одна полоса (MyBoard, иконки, отмена) + счётчик;
 * панель инструментов вынесена в плавающий блок.
 */
export const STUDIO_CONSOLE_MOBILE_HEADER_PX = 64;
/** @deprecated Используйте STUDIO_CONSOLE_HEIGHT_PX */
export const TOOLBAR_HEIGHT_PX = STUDIO_CONSOLE_HEIGHT_PX;

export type Tool = "pencil" | "eraser" | "text" | "pan" | ShapeTool;

export const PENCIL_SWATCHES = [
  { key: "black", color: "#000000" },
  { key: "white", color: "#ffffff" },
  { key: "yellow", color: "#facc15" },
  { key: "red", color: "#ef4444" },
  { key: "blue", color: "#2563eb" },
  { key: "green", color: "#16a34a" },
] as const;

export type TextSizeOption = 10 | 14 | 18;
export type TextFontOption = "Arial" | "Verdana";

/** @see innerGroupClass / toolBtn* в StudioConsole (dark / ivory / light) */

export type { BoardChrome } from "../lib/boardTheme";
export type BoardExportFormat = "png" | "jpeg" | "pdf" | "pdf-a4" | "pdf-a3";

type StudioConsoleProps = {
  roomRole:RoomRole;
  activeTool: Tool;
  pencilColor: string;
  pencilWidth: 1 | 3 | 5;
  isImageDeleteMode: boolean;
  isSavingToDrawings: boolean;
  saveSuccessTick?: number;
  /** Фоновые сетевые операции (Supabase, Storage, подготовка снимка). */
  isProcessing?: boolean;
  /** Увеличивается при ошибке фоновой операции — кратко подсвечивает иконку обновления. */
  networkErrorTick?: number;
  onBackgroundNetworkError?: () => void;
  textFontSize: TextSizeOption;
  textFontFamily: TextFontOption;
  textColor: string;
  collabRoomId: string;
  collabParticipants: number;
  collabPresence:RoomPresence[];
  roomFull: boolean;
  maxRoomParticipants: number;
  fileInputRef: RefObject<HTMLInputElement | null>;
  boardChrome: BoardChrome;
  /** Та же ширина, что и рабочее поле (только `w-…`). */
  boardContentWidthClass: string;
  boardToolbarMaxClass: string;
  canUndo: boolean;
  onUndo: () => void;
  canRedo: boolean;
  onRedo: () => void;
  onImportProject: () => void;
  onMyBoardInvert: () => void;
  onMyBoardComfort: () => void;
  onPaletteColor: (hex: string) => void;
  onPencilWidthChange: (nextWidth: 1 | 3 | 5) => void;
  onEraser: () => void;
  onPencil: () => void;
  onTextFont: (font: TextFontOption) => void;
  onShape: (shape: ShapeTool) => void;
  onPan: () => void;
  onTextSize: (px: TextSizeOption) => void;
  onAddText: () => void;
  onAddImage: () => void;
  onToggleImageDelete: () => void;
  onSaveToDatabase: (name:string) => void | Promise<void>;
  defaultWorkName: string;
  onPrepareFile:(format:DocumentFileFormat)=>Promise<File>;
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onNewDocument?: () => void | Promise<void>;
  onPrepareUpdate: () => Promise<void>;
};

export default function StudioConsole({
  roomRole,
  activeTool,
  pencilColor,
  pencilWidth,
  isImageDeleteMode,
  isSavingToDrawings,
  saveSuccessTick = 0,
  isProcessing = false,
  networkErrorTick = 0,
  onBackgroundNetworkError,
  textFontSize,
  textFontFamily,
  textColor,
  collabRoomId,
  collabParticipants,
  collabPresence,
  roomFull,
  maxRoomParticipants,
  fileInputRef,
  boardChrome,
  boardContentWidthClass,
  boardToolbarMaxClass,
  canUndo,
  onUndo,
  canRedo,
  onRedo,
  onImportProject,
  onMyBoardInvert,
  onMyBoardComfort,
  onPaletteColor,
  onPencilWidthChange,
  onEraser,
  onPencil,
  onTextFont,
  onShape,
  onPan,
  onTextSize,
  onAddText,
  onAddImage,
  onToggleImageDelete,
  onSaveToDatabase,
  defaultWorkName,
  onPrepareFile,
  onFileChange,
  onNewDocument,
  onPrepareUpdate,
}: StudioConsoleProps) {
  const path = usePathname();
  const { t } = useLocale();
  const { isOpen: libraryOpen, open: openLibrary } = useLibraryModal();
  const isHome = path === "/";
  const isLibrary = libraryOpen;
  const dark = boardChrome === "dark";
  const ivory = boardChrome === "ivory";

  const navLinkClass = (active: boolean) =>
    cn(
      "inline-flex items-center justify-center gap-0 rounded-full border px-2.5 text-sm font-medium shadow-sm transition",
      dark
        ? active
          ? "border-zinc-500 bg-zinc-800 text-zinc-100"
          : "border-zinc-600 bg-zinc-900 text-zinc-100 hover:bg-zinc-800"
        : ivory
          ? active
            ? "border-stone-400 bg-[#ddd8c8] text-stone-900"
            : "border-stone-300 bg-[#e8e4d4] text-stone-900 hover:bg-[#ddd8c8]"
          : active
            ? "border-zinc-400 bg-gray-100 text-zinc-900"
            : "border-zinc-200 bg-white text-zinc-900 hover:bg-gray-100",
    );

  const myBoardChipClass = () =>
    cn(
      "inline-flex h-9 min-w-9 items-center justify-center gap-0 rounded-full border px-2.5 text-sm font-medium shadow-md transition",
      ivory
        ? "border-stone-400 bg-[#e0dbc9] text-stone-900 hover:bg-[#d5cfbc]"
        : dark
          ? "border-zinc-200 bg-white text-zinc-900 hover:bg-zinc-100"
          : "border-zinc-800 bg-zinc-900 text-white hover:bg-zinc-800",
    );

  /** Группы кисти/текста/картинки: как chip-и навигации, с инверсией и «слоновой костью». */
  const innerGroupClass = cn(
    "inline-flex h-8 min-h-8 shrink-0 items-center gap-0.5 rounded-xl border px-1.5",
    dark
      ? "border-zinc-600/80 bg-zinc-800/55"
      : ivory
        ? "border-stone-300/80 bg-[#e4dfd0]/90"
        : "border-zinc-200/80 bg-zinc-50/50",
  );

  /** Оболочка переносимой панели (с ручкой сверху). */
  const toolsFloatShellClass = cn(
    "flex w-max min-w-0 max-w-full flex-col overflow-hidden p-0",
    "max-w-[min(100vw-1rem,653px)]",
    "rounded-2xl border shadow-lg ring-1",
    dark
      ? "border-zinc-500/80 bg-zinc-800/95 shadow-zinc-950/50 ring-white/10"
      : ivory
        ? "border-stone-400/80 bg-[#f0ece1]/95 shadow-stone-900/25 ring-stone-500/30"
        : "border-zinc-200/90 bg-white/98 shadow-zinc-900/15 ring-zinc-300/80",
  );
  const toolsFloatHandleClass = cn(
    "flex h-5 w-full shrink-0 touch-none select-none items-center justify-center border-b",
    "cursor-grab border-black/10 active:cursor-grabbing",
    "dark:border-white/15",
    dark ? "bg-zinc-800" : ivory ? "bg-[#e8e2d4]/95" : "bg-zinc-100/90",
  );

  const toolButtonBase = cn(
    "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border-0 p-0 transition outline-none",
    dark ? "text-zinc-100" : ivory ? "text-stone-900" : "text-zinc-900",
  );
  const toolButtonInactive = dark
    ? "bg-transparent hover:bg-zinc-700/90"
    : ivory
      ? "bg-transparent hover:bg-[#cec6b0]/90"
      : "bg-transparent hover:bg-zinc-100/90";
  const toolButtonActive = dark ? "bg-zinc-600" : ivory ? "bg-[#c4b8a0]" : "bg-zinc-200";


  const swatchSelectedRing = dark
    ? "ring-2 ring-inset ring-zinc-100 scale-110"
    : ivory
      ? "ring-2 ring-inset ring-stone-700/70 scale-110"
      : "ring-2 ring-inset ring-zinc-900 scale-110";

  const imageDeleteActive = dark
    ? "bg-red-950/50 text-red-300 hover:bg-red-950/70"
    : ivory
      ? "bg-red-100/90 text-red-800 hover:bg-red-100"
      : "bg-red-100 text-red-700 hover:bg-red-50";

  const navMoreMenuSurface = cn(
    "fixed z-[96] max-h-[min(90vh,calc(100vh-4rem))] overflow-y-auto rounded-xl border py-1.5 shadow-xl",
    dark
      ? "border-zinc-600 bg-zinc-800 text-zinc-100"
      : ivory
        ? "border-stone-300 bg-[#f4efe4] text-stone-900"
        : "border-zinc-200 bg-white text-zinc-900",
  );
  const navMoreRow = cn(
    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition",
    dark
      ? "text-zinc-100 hover:bg-zinc-700/90"
      : ivory
        ? "text-stone-900 hover:bg-[#ddd8c8]/90"
        : "text-zinc-800 hover:bg-zinc-50",
  );
  const navMoreRowLink = cn(
    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition",
    dark
      ? "text-zinc-100 hover:bg-zinc-700/90"
      : ivory
        ? "text-stone-900 hover:bg-[#ddd8c8]/90"
        : "text-zinc-800 hover:bg-zinc-50",
  );
  const navMoreDivider = dark ? "bg-zinc-600" : ivory ? "bg-stone-300" : "bg-zinc-200";
  const saveNamePopoverClass = cn(
    "absolute left-0 right-0 top-full z-[80] mt-1.5 rounded-md border p-2 shadow-lg",
    dark
      ? "border-zinc-600 bg-zinc-900"
      : ivory
        ? "border-stone-300 bg-[#ebe6d8]"
        : "border-zinc-200 bg-white",
  );
  const formLabelClass = dark ? "text-zinc-300" : ivory ? "text-stone-600" : "text-zinc-700";
  const workNameInputClass = cn(
    "min-w-0 flex-1 rounded-md border px-2 py-1.5 text-sm focus:outline-none focus:ring-1",
    dark
      ? "border-zinc-500 bg-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-400 focus:ring-zinc-500"
      : ivory
        ? "border-stone-400 bg-[#faf8f3] text-stone-900 placeholder:text-stone-400 focus:border-stone-500 focus:ring-stone-400"
        : "border-zinc-300 bg-white text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-500 focus:ring-zinc-400",
  );
  const saveMenuRowClass = (isOpen: boolean) =>
    cn(
      "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition",
      isSavingToDrawings
        ? "cursor-not-allowed opacity-50"
        : isOpen
          ? dark
            ? "bg-zinc-700 text-zinc-100"
            : ivory
              ? "bg-[#d5cfbc] text-stone-900"
              : "bg-zinc-200 text-zinc-900"
          : dark
            ? "text-zinc-100 hover:bg-zinc-700/90"
            : ivory
              ? "text-stone-900 hover:bg-[#ddd8c8]/90"
              : "text-zinc-800 hover:bg-zinc-50",
    );
  const saveConfirmIconBtn = cn(
    "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border transition",
    dark
      ? "border-zinc-200 bg-zinc-200 text-zinc-900 hover:bg-zinc-100"
      : ivory
        ? "border-stone-600 bg-stone-800 text-[#f4efe4] hover:bg-stone-700"
        : "border-zinc-800 bg-zinc-900 text-white hover:bg-zinc-800",
  );
  const shareDialogSurface = cn(
    "relative z-[1] w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-2xl border p-5 shadow-2xl",
    dark
      ? "border-zinc-600 bg-zinc-800"
      : ivory
        ? "border-stone-300 bg-[#f4efe4]"
        : "border-zinc-200 bg-white",
  );
  const shareDialogTitle = dark ? "text-zinc-100" : ivory ? "text-stone-900" : "text-zinc-900";
  const shareDialogMuted = dark ? "text-zinc-400" : ivory ? "text-stone-600" : "text-zinc-500";
  const shareDialogBody = dark ? "text-zinc-300" : ivory ? "text-stone-800" : "text-zinc-700";
  const shareCloseBtn = cn(
    "flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition",
    dark
      ? "text-zinc-400 hover:bg-zinc-700 hover:text-zinc-100"
      : ivory
        ? "text-stone-500 hover:bg-[#e8e4d4] hover:text-stone-900"
        : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900",
  );
  const shareFieldLabel = dark ? "text-zinc-400" : ivory ? "text-stone-600" : "text-zinc-500";
  const shareMono = dark ? "text-zinc-200" : ivory ? "text-stone-900" : "text-zinc-900";
  const shareMonoSm = dark ? "text-zinc-400" : ivory ? "text-stone-700" : "text-zinc-700";
  const shareCopyBtn = cn(
    "mt-2 w-full rounded-lg border py-2 text-sm font-medium transition",
    dark
      ? "border-zinc-500 bg-zinc-700/80 text-zinc-100 hover:bg-zinc-700"
      : ivory
        ? "border-stone-400 bg-[#e8e4d4] text-stone-900 hover:bg-[#ddd8c8]"
        : "border-zinc-300 bg-zinc-50 text-zinc-800 hover:bg-zinc-100",
  );
  const shareNativeBtn = cn(
    "inline-flex w-full items-center justify-center rounded-lg border px-4 py-2.5 text-sm font-medium transition sm:w-auto",
    dark
      ? "border-zinc-200 bg-zinc-200 text-zinc-900 hover:bg-zinc-100"
      : ivory
        ? "border-stone-700 bg-stone-800 text-[#f4efe4] hover:bg-stone-700"
        : "border-zinc-800 bg-zinc-900 text-white hover:bg-zinc-800",
  );
  const shareDoneBtn = cn(
    "inline-flex w-full items-center justify-center rounded-lg border px-4 py-2.5 text-sm font-medium transition sm:w-auto",
    dark
      ? "border-zinc-500 bg-zinc-700/50 text-zinc-100 hover:bg-zinc-700"
      : ivory
        ? "border-stone-300 bg-[#e8e4d4] text-stone-900 hover:bg-[#ddd8c8]"
        : "border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50",
  );

  /** Участники: те же плоскости, что на неактивных пунктах навигации, без тени; как плотный chip рядом с квадратными кнопками. */
  const participantStatusPill = (
    <InviteMenu room={collabRoomId} role={roomRole} presence={collabPresence} dark={dark} ivory={ivory}>
    <button type="button"
      className={cn(
        "inline-flex h-9 min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium tabular-nums transition",
        dark
          ? "border-zinc-600 bg-zinc-900 text-zinc-100 shadow-none hover:bg-zinc-800"
          : ivory
            ? "border-stone-300 bg-[#e8e4d4] text-stone-900 shadow-none hover:bg-[#ddd8c8]"
            : "border-zinc-200 bg-white text-zinc-900 shadow-none hover:bg-gray-100",
      )}
      aria-label={t("room.participantsAria", { a: collabParticipants, b: maxRoomParticipants })}
      title={t("room.participantsTitle")}
    >
      <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-hidden />
      <span>
        {collabParticipants}
        <span className={dark ? "text-zinc-500" : ivory ? "text-stone-400" : "text-zinc-400"}>/</span>
        {maxRoomParticipants}
      </span>
    </button>
    </InviteMenu>
  );

  const myBoardLongTimerRef = useRef<number | null>(null);
  const myBoardLongConsumedRef = useRef(false);

  const clearMyBoardLongTimer = () => {
    if (myBoardLongTimerRef.current != null) {
      window.clearTimeout(myBoardLongTimerRef.current);
      myBoardLongTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearMyBoardLongTimer();
    };
  }, []);

  const isPencilActive = activeTool === "pencil" && !isImageDeleteMode;
  const isEraserActive = activeTool === "eraser" && !isImageDeleteMode;

  /** Три горизонтальные полоски слева от карандаша: сверху 1px, середина 3px, снизу 5px. */
  const pencilWidthStripeControl = (
    <div
      className="mr-0.5 flex h-7 w-6 shrink-0 flex-col gap-px"
      role="group"
      aria-label={t("pencil.groupWidth")}
    >
      {([1, 3, 5] as const).map((w) => {
        const active = pencilWidth === w;
        return (
          <button
            key={w}
            type="button"
            onClick={() => onPencilWidthChange(w)}
            className={cn(
              "flex min-h-0 flex-1 w-full items-center justify-center rounded-sm border-0 p-0 transition outline-none",
              active
                ? dark
                  ? "bg-zinc-600 ring-1 ring-inset ring-zinc-400/40"
                  : ivory
                    ? "bg-[#c4b8a0] ring-1 ring-inset ring-stone-500/45"
                    : "bg-zinc-200 ring-1 ring-inset ring-zinc-400/50"
                : dark
                  ? "hover:bg-zinc-700/80"
                  : ivory
                    ? "hover:bg-[#d5cfbc]"
                    : "hover:bg-zinc-100",
            )}
            title={t("pencil.width", { w })}
            aria-pressed={active}
            aria-label={t("pencil.widthLine", { w })}
          >
            <span
              className={cn(
                "block w-full max-w-[18px] rounded-full",
                dark ? "bg-zinc-100" : ivory ? "bg-stone-800" : "bg-zinc-900",
              )}
              style={{ height: w }}
              aria-hidden
            />
          </button>
        );
      })}
    </div>
  );

  const [saveNameOpen, setSaveNameOpen] = useState(false);
  const [qrCode, setQrCode] = useState<{ invite: string; data: string } | null>(null);
  const [workName, setWorkName] = useState(defaultWorkName);
  const popoverId = useId();
  const sharePanelTitleId = useId();
  const saveGroupRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setWorkName((prev) => (saveNameOpen ? prev : defaultWorkName));
  }, [defaultWorkName, saveNameOpen]);

  useEffect(() => {
    if (!saveNameOpen) {
      return;
    }
    const onDown = (e: MouseEvent) => {
      const t = e.target;
      if (
        t instanceof Node &&
        saveGroupRef.current &&
        !saveGroupRef.current.contains(t)
      ) {
        setSaveNameOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [saveNameOpen]);

  const handleMainSaveClick = () => {
    if (roomRole!=="owner"||isSavingToDrawings) {
      return;
    }
    setWorkName(defaultWorkName);
    setSaveNameOpen(true);
  };

  const handleConfirmSave = () => {
    if(roomRole!=="owner")return;
    const name = workName.trim() || defaultWorkName;
    setSaveNameOpen(false);
    void Promise.resolve(onSaveToDatabase(name));
  };

  const buildRoomInviteUrl = (): string | null => {
    if (typeof window === "undefined") {
      return null;
    }
    const room = collabRoomId?.trim();
    if (!room) {
      return null;
    }
    if(roomRole!=="owner")return null;
    return buildInviteUrl(window.location.origin,room,"editor");
  };

  const isValidRoomInviteUrl = (url: string): boolean => {
    try {
      const u = new URL(url);
      const pathRoom = u.pathname.startsWith("/room/") ? decodeURIComponent(u.pathname.slice(6)) : "";
      return Boolean(pathRoom && pathRoom === collabRoomId.trim());
    } catch {
      return false;
    }
  };

  const [refreshErrorFlash, setRefreshErrorFlash] = useState(false);
  const [saveSuccessFlash, setSaveSuccessFlash] = useState(false);
  const [sharePanelOpen, setSharePanelOpen] = useState(false);
  const [fileAction,setFileAction]=useState<{format:DocumentFileFormat;mode:"download"|"share";file:File|null;busy:boolean;error:boolean}|null>(null);
  const fileRequest=useRef(0);
  const closeFileAction=()=>{fileRequest.current++;setFileAction(null);};
  const openFileAction=async(format:DocumentFileFormat,mode:"download"|"share")=>{
    const request=++fileRequest.current;setFileAction({format,mode,file:null,busy:true,error:false});
    try{const file=await onPrepareFile(format);if(fileRequest.current===request)setFileAction({format,mode,file,busy:false,error:false});}
    catch(e){console.warn("File preparation failed",e);if(fileRequest.current===request)setFileAction({format,mode,file:null,busy:false,error:true});}
  };
  const [navMoreOpen, setNavMoreOpen] = useState(false);
  const [updateStatus,setUpdateStatus]=useState<"idle"|"checking"|"current"|"offline"|"saving"|"failed"|"saveFailed">("idle");
  const updateInFlight=useRef(false);
  const runAppUpdate=async()=>{
    if(updateInFlight.current||isSavingToDrawings||isProcessing)return;
    if(!navigator.onLine){setUpdateStatus("offline");return;}
    updateInFlight.current=true;setUpdateStatus("checking");
    try{
      const result=await checkAppVersion();
      if(result==="current"){setUpdateStatus("current");return;}
      if(!window.confirm(t(roomRole==="owner"?"update.confirm":"update.guestConfirm"))){setUpdateStatus("idle");return;}
      setUpdateStatus("saving");
      try{await onPrepareUpdate();}
      catch(error){console.warn("Update cancelled: local document backup failed",error);setUpdateStatus("saveFailed");return;}
      await refreshAppWorker();
      window.location.reload();
    }catch(error){console.warn("App version check failed",error);setUpdateStatus("failed");}
    finally{updateInFlight.current=false;}
  };
  const [navMorePos, setNavMorePos] = useState<{ top: number; left: number } | null>(null);
  const navMoreAnchorRef = useRef<HTMLElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [textSettingsOpen, setTextSettingsOpen] = useState(false);
  const textLongTimer = useRef<number | null>(null);
  const textLongConsumed = useRef(false);
  const clearTextLongTimer = () => {
    if (textLongTimer.current !== null) window.clearTimeout(textLongTimer.current);
    textLongTimer.current = null;
  };
  useEffect(() => () => clearTextLongTimer(), []);
  const panelDragRef = useRef<{ id: number; x: number; y: number; baseX: number; baseY: number; started: number; moved: boolean } | null>(null);
  const [toolsPanelPos, setToolsPanelPos] = useState({ x: 16, y: 70 });
  const toolsPanelRef = useRef<HTMLDivElement | null>(null);

  const clampPanel = useCallback((p: { x: number; y: number }) => {
    const el = toolsPanelRef.current;
    const dw = el?.offsetWidth ?? 320;
    const dh = el?.offsetHeight ?? 72;
    return {
      x: Math.max(8, Math.min(window.innerWidth - dw - 8, p.x)),
      y: Math.max(8, Math.min(window.innerHeight - dh - 8, p.y)),
    };
  }, []);

  useLayoutEffect(() => {
    let p = { x: window.innerWidth - 428, y: STUDIO_CONSOLE_HEIGHT_PX + 8 };
    if (window.innerWidth < 640) p = { x: 8, y: window.innerHeight - (toolsPanelRef.current?.offsetHeight ?? 96) - 16 };
    try {
      const saved = JSON.parse(localStorage.getItem(FLOATING_TOOLS_POS_KEY) ?? "null");
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) p = saved;
    } catch { /* storage unavailable */ }
    setToolsPanelPos(clampPanel(p));
    const onResize = () => setToolsPanelPos(clampPanel);
    window.addEventListener("resize", onResize);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
    if (toolsPanelRef.current) observer?.observe(toolsPanelRef.current);
    return () => { window.removeEventListener("resize", onResize); observer?.disconnect(); };
  }, [clampPanel]);

  const onToolsPanelHandlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    e.stopPropagation();
    panelDragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY,
      baseX: toolsPanelPos.x, baseY: toolsPanelPos.y, started: performance.now(), moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onToolsPanelHandlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = panelDragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && e.pointerType !== "mouse" && performance.now() - d.started < 450) {
      if (Math.hypot(dx, dy) > 10) panelDragRef.current = null;
      return;
    }
    d.moved = true;
    setToolsPanelPos(clampPanel({ x: d.baseX + dx, y: d.baseY + dy }));
  };

  const onToolsPanelHandlePointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = panelDragRef.current;
    if (!d || d.id !== e.pointerId) return;
    panelDragRef.current = null;
    if (d.moved) {
      const p = clampPanel(e.type === "pointerup"
        ? { x: d.baseX + e.clientX - d.x, y: d.baseY + e.clientY - d.y }
        : toolsPanelPos);
      setToolsPanelPos(p);
      try { localStorage.setItem(FLOATING_TOOLS_POS_KEY, JSON.stringify(p)); } catch { /* storage unavailable */ }
    }
  };

  useEffect(() => {
    if (!networkErrorTick) {
      return;
    }
    setRefreshErrorFlash(true);
    const id = window.setTimeout(() => setRefreshErrorFlash(false), 2200);
    return () => window.clearTimeout(id);
  }, [networkErrorTick]);

  useEffect(() => {
    if (!saveSuccessTick) {
      return;
    }
    setSaveSuccessFlash(true);
    const id = window.setTimeout(() => setSaveSuccessFlash(false), 1200);
    return () => window.clearTimeout(id);
  }, [saveSuccessTick]);

  const flashRefreshError = () => {
    onBackgroundNetworkError?.();
  };

  const NAV_MORE_MENU_W = 232;

  const layoutNavMore = useCallback(() => {
    const el = navMoreAnchorRef.current;
    if (!el || typeof window === "undefined") {
      return;
    }
    const r = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, window.innerWidth - NAV_MORE_MENU_W - 8));
    setNavMorePos({ top: r.bottom + 6, left });
  }, []);

  const closeNavMore = useCallback(() => {
    setNavMoreOpen(false);
    setNavMorePos(null);
    navMoreAnchorRef.current = null;
    setSaveNameOpen(false);
  }, []);

  const toggleNavMore = useCallback(
    (anchor: HTMLElement) => {
      if (navMoreOpen && navMoreAnchorRef.current === anchor) {
        closeNavMore();
        return;
      }
      navMoreAnchorRef.current = anchor;
      setNavMoreOpen(true);
    },
    [navMoreOpen, closeNavMore],
  );

  useLayoutEffect(() => {
    if (!navMoreOpen) {
      setNavMorePos(null);
      return;
    }
    layoutNavMore();
    const onScrollOrResize = () => layoutNavMore();
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [navMoreOpen, layoutNavMore]);

  useEffect(() => {
    if (!navMoreOpen || typeof document === "undefined") {
      return;
    }
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      const menuEl = document.getElementById("nav-console-more-menu");
      if (menuEl?.contains(t)) {
        return;
      }
      if (navMoreAnchorRef.current?.contains(t)) {
        return;
      }
      closeNavMore();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [navMoreOpen, closeNavMore]);

  useEffect(() => {
    if (!navMoreOpen) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeNavMore();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [navMoreOpen, closeNavMore]);

  useEffect(() => {
    if (!sharePanelOpen) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSharePanelOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sharePanelOpen]);

  const copyRoomIdToClipboard = async () => {
    const id = collabRoomId?.trim();
    if (!id) {
      flashRefreshError();
      return;
    }
    try {
      await navigator.clipboard.writeText(id);
    } catch {
      flashRefreshError();
    }
  };

  const copyInviteUrlToClipboard = async () => {
    const url = buildRoomInviteUrl();
    if (!url || !isValidRoomInviteUrl(url)) {
      flashRefreshError();
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      flashRefreshError();
    }
  };

  /** Системное меню «Поделиться» (файл доски + текст), если доступно. */
  const runSystemShare = async () => {
    const url = buildRoomInviteUrl();
    if (!url || !isValidRoomInviteUrl(url)) {
      flashRefreshError();
      return false;
    }
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ url });
        return true;
      } catch (e) {
        const name = e instanceof DOMException ? e.name : (e as Error)?.name;
        if (name === "AbortError") {
          return true;
        }
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      flashRefreshError();
      return false;
    }
  };

  const openEmailInvite = () => {
    const url = buildRoomInviteUrl();
    if (!url || !isValidRoomInviteUrl(url)) {
      flashRefreshError();
      return;
    }
    const subject = encodeURIComponent(t("share.subject"));
    const body = encodeURIComponent(t("share.joinText",{url}));
    window.location.href = `mailto:?subject=${subject}&body=${body}`;
  };

  const isTextActive = activeTool === "text" && !isImageDeleteMode;
  const styleEnabled = !isImageDeleteMode && activeTool !== "eraser" && activeTool !== "pan";
  const activeColor = isTextActive ? textColor : pencilColor;
  const toolbarContent = (
    <div className={innerGroupClass}>
      {styleEnabled && !isTextActive && pencilWidthStripeControl}
      {styleEnabled && isTextActive && <div role="group" aria-label={t("text.sizeGroup")} className="flex items-center gap-0.5">
        {([10,14,18] as const).map(n=><button key={n} type="button" aria-label={t("text.allN",{n})}
          aria-pressed={textFontSize===n} onClick={()=>onTextSize(n)}
          className={cn(toolButtonBase,"h-6 w-5",textFontSize===n?toolButtonActive:toolButtonInactive)}>
          <span style={{fontSize:n}}>T</span>
        </button>)}
      </div>}
      {styleEnabled && <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
        <div className="grid grid-cols-3 grid-rows-2 gap-0.5" role="group" aria-label={t("pencil.colors")}>
          {PENCIL_SWATCHES.map(sw=><button key={sw.key} type="button"
            onClick={()=>onPaletteColor(sw.color)}
            className={cn("h-2.5 w-2.5 rounded-full border-0 p-0",activeColor.toLowerCase()===sw.color?swatchSelectedRing:sw.key==="white"?"ring-1 ring-inset ring-zinc-400":"")}
            style={{backgroundColor:sw.color}} title={t("pencil.swatch",{c:t(`color.${sw.key}`)})}
            aria-label={t("pencil.swatch",{c:t(`color.${sw.key}`)})}
            aria-pressed={activeColor.toLowerCase()===sw.color}/>)}
        </div>
        <PopoverTrigger asChild>
          <button type="button" aria-label={t("settings.colorLabel")} title={t("settings.colorLabel")} className="mx-0.5 h-4 w-4 shrink-0 rounded-full border border-zinc-400" style={{backgroundColor:activeColor}}/>
        </PopoverTrigger>
        <PopoverContent side="top" className={cn("w-48",dark&&"border-zinc-600 bg-zinc-800 text-zinc-100",ivory&&"border-stone-300 bg-[#f4efe4] text-stone-900")}>
          <ColorPicker color={activeColor} onChange={onPaletteColor}/>
        </PopoverContent>
      </Popover>}
      <button type="button" onClick={onEraser} className={cn(toolButtonBase,"h-6 w-6",isEraserActive?toolButtonActive:toolButtonInactive)}
        title={t("eraser.aria")} aria-pressed={isEraserActive} aria-label={t("eraser.aria")}>
        <Eraser className="h-4 w-4" strokeWidth={ICON} aria-hidden/>
      </button>
    </div>
  );

  const pencilButton = <button type="button" onClick={onPencil}
    className={cn(toolButtonBase,"h-8 w-8",isPencilActive?toolButtonActive:toolButtonInactive)}
    aria-label={t("pencil.aria")} aria-pressed={isPencilActive} title={t("pencil.aria")}>
    <Pencil className="h-4 w-4" strokeWidth={ICON} aria-hidden/>
  </button>;

  const textButton = <Popover open={textSettingsOpen} onOpenChange={setTextSettingsOpen}>
    <PopoverTrigger asChild>
      <button type="button" className={cn(toolButtonBase,"h-8 w-8 touch-none select-none",isTextActive?toolButtonActive:toolButtonInactive)}
        aria-label={t("text.addNew")} title={t("text.holdSettings")}
        onPointerDown={e=>{
          if(!e.isPrimary||e.button!==0)return;
          clearTextLongTimer();textLongConsumed.current=false;
          textLongTimer.current=window.setTimeout(()=>{textLongConsumed.current=true;setTextSettingsOpen(true);},550);
        }}
        onPointerUp={clearTextLongTimer} onPointerLeave={clearTextLongTimer} onPointerCancel={clearTextLongTimer}
        onContextMenu={e=>{e.preventDefault();clearTextLongTimer();textLongConsumed.current=true;setTextSettingsOpen(true);}}
        onClick={e=>{e.preventDefault();if(textLongConsumed.current){textLongConsumed.current=false;return;}setTextSettingsOpen(false);onAddText();}}>
        <Type className="h-4 w-4" strokeWidth={ICON} aria-hidden/>
      </button>
    </PopoverTrigger>
    <PopoverContent side="top" align="center" onOpenAutoFocus={e=>e.preventDefault()} onCloseAutoFocus={e=>e.preventDefault()}
      className={cn("w-52",dark&&"border-zinc-600 bg-zinc-800 text-zinc-100",ivory&&"border-stone-300 bg-[#f4efe4] text-stone-900")}>
      <div className="text-xs font-medium">{t("text.sizeGroup")}</div>
      <div className="my-2 flex gap-2" role="group" aria-label={t("text.sizeGroup")}>
        {([10,14,18] as const).map(n=><button type="button" key={n} aria-label={t("text.allN",{n})} aria-pressed={textFontSize===n}
          className={cn(toolButtonBase,"h-9 flex-1",textFontSize===n?toolButtonActive:toolButtonInactive)} onPointerDown={e=>e.preventDefault()} onClick={()=>onTextSize(n)}>
          <span style={{fontSize:n}}>T</span><span className="ml-1 text-[10px]">{n}</span>
        </button>)}
      </div>
      <div className="text-xs font-medium">{t("text.font")}</div>
      <div className="mt-1 flex gap-1">
        {(["Arial","Verdana"] as const).map(font=><button key={font} type="button" aria-pressed={textFontFamily===font}
          className={cn("flex-1 rounded-md px-2 py-2 text-xs",textFontFamily===font?toolButtonActive:toolButtonInactive)}
          style={{fontFamily:font}} onPointerDown={e=>e.preventDefault()} onClick={()=>onTextFont(font)}>{font}</button>)}
      </div>
    </PopoverContent>
  </Popover>;

  const mainToolsRowContent = (
    <div className={cn("flex w-fit max-w-full min-w-0 flex-wrap items-center gap-1.5 px-2 py-1.5",boardToolbarMaxClass)}
      role="toolbar" aria-label={t("header.mainToolbar")}>
      {toolbarContent}{pencilButton}{textButton}
      <button type="button" onClick={onAddImage} className={cn(toolButtonBase,"h-8 w-8",toolButtonInactive)} aria-label={t("image.add")}><ImageIcon className="h-4 w-4" strokeWidth={ICON}/></button>
      <button type="button" onClick={onToggleImageDelete} className={cn(toolButtonBase,"h-8 w-8",isImageDeleteMode?imageDeleteActive:toolButtonInactive)} aria-pressed={isImageDeleteMode} aria-label={t("image.removeAria")}><Trash2 className="h-4 w-4" strokeWidth={ICON}/></button>
      <button type="button" disabled={!canUndo} onClick={onUndo} className={cn(toolButtonBase,"h-8 w-8 disabled:opacity-40",toolButtonInactive)} aria-label={t("nav.undo")}><Undo2 className="h-4 w-4" strokeWidth={ICON}/></button>
    </div>
  );

  const [polygonSides, setPolygonSides] = useState(5);
  const [prismSides, setPrismSides] = useState(3);
  const [geometryMenu, setGeometryMenu] = useState<"2d" | "3d" | null>(null);
  const geometryTools = (
    <div className={cn(innerGroupClass, "shrink-0 self-start")}>
      <button type="button" onClick={onPan} aria-pressed={activeTool==="pan"}
        aria-label={t("tools.pan")} title={t("tools.pan")}
        className={cn(toolButtonBase,"h-8 w-8 rounded-md",activeTool==="pan"?toolButtonActive:toolButtonInactive)}>
        <Move className="h-4 w-4" strokeWidth={ICON} aria-hidden />
      </button>
      {(["2d","3d"] as const).map(kind => (
        <Popover key={kind} open={geometryMenu === kind} onOpenChange={open=>setGeometryMenu(open?kind:null)}>
          <PopoverTrigger asChild>
            <button type="button" aria-label={t(kind==="2d"?"shape.2d":"shape.3d")}
              className={cn(toolButtonBase,"h-8 w-8 rounded-md text-xs font-semibold",geometryMenu===kind?toolButtonActive:toolButtonInactive)}>
              {kind==="2d"?"△":"3D"}
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className={cn("z-[100] max-h-[65dvh] w-[min(320px,calc(100vw-24px))] overflow-y-auto p-2",
            dark && "border-zinc-600 bg-zinc-800 text-zinc-100", ivory && "border-stone-300 bg-[#f4efe4] text-stone-900")}>
            <label className="mb-2 flex items-center justify-between gap-2 text-xs">
              {t("shape.sides")}
              <select className="rounded border bg-transparent px-2 py-1" value={kind==="2d"?polygonSides:prismSides}
                onChange={e=>kind==="2d"?setPolygonSides(Number(e.target.value)):setPrismSides(Number(e.target.value))}>
                {Array.from({length:10},(_,i)=>i+3).map(n=><option key={n} value={n} className="text-black">{n}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-3 gap-1">
              {(kind==="2d"?SHAPES_2D:SHAPES_3D).map(item=>{
                const key=item.split(":")[0];
                const shape:ShapeTool=key==="polygon"?`polygon:${polygonSides}`:key==="prism"?`prism:${prismSides}`:item;
                const label=t(`shape.${key}`);
                const d=shapePath(shape,{x:12,y:12},{x:52,y:52})??"";
                return <button key={item} type="button" title={label} aria-label={label} aria-pressed={activeTool===shape}
                  onClick={()=>{onShape(shape);setGeometryMenu(null);}}
                  className={cn("flex min-h-14 min-w-0 flex-col items-center justify-center rounded-md p-1 text-[10px]",activeTool===shape?toolButtonActive:toolButtonInactive)}>
                  <svg viewBox="0 0 64 64" className="h-9 w-9" aria-hidden="true"><path d={d} stroke="currentColor" strokeWidth={key==="wave"?0.75:1.5} fill="none" strokeLinecap="round" strokeLinejoin="round"/></svg>
                  <span className="max-w-full break-words text-center leading-tight">{label}</span>
                </button>;
              })}
            </div>
          </PopoverContent>
        </Popover>
      ))}
    </div>
  );
  const floatingMainTools = (
    <div
      ref={toolsPanelRef}
      className="fixed z-[85] max-w-[calc(100vw-16px)] touch-manipulation will-change-transform"
      style={{ left: toolsPanelPos.x, top: toolsPanelPos.y }}
    >
      <div className={toolsFloatShellClass}>
        <button
          type="button"
          className={cn(toolsFloatHandleClass,"touch-none")}
          onPointerDown={onToolsPanelHandlePointerDown}
          onPointerMove={onToolsPanelHandlePointerMove}
          onPointerUp={onToolsPanelHandlePointerEnd}
          onPointerCancel={onToolsPanelHandlePointerEnd}
          onLostPointerCapture={onToolsPanelHandlePointerEnd}
          title={t("toolsPanel.dragHandle")}
          aria-label={t("toolsPanel.dragHandle")}
        >
          <GripHorizontal
            className={cn("h-3.5 w-3.5", dark ? "text-zinc-500" : ivory ? "text-stone-500" : "text-zinc-400")}
            strokeWidth={ICON}
            aria-hidden
          />
        </button>
        {mainToolsRowContent}
        {geometryTools}
      </div>
    </div>
  );

  return (
    <>
      {roomRole!=="viewer"&&floatingMainTools}
      <div className="fixed inset-x-0 top-0 z-[70] sm:hidden">
        <div
          className={cn(
            "mx-auto flex w-full min-w-0 justify-center px-2.5 pt-2",
            BOARD_OUTER_MAX_CLASS,
          )}
        >
          <div
            className="flex w-full min-w-0 flex-col gap-1.5"
          >
        <div className="grid w-full min-w-0 grid-cols-[1fr_auto] items-center gap-1.5">
        <div className="flex min-w-0 flex-nowrap items-center justify-start gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Link
            href="/"
            className={cn(myBoardChipClass(), "min-h-9 shrink-0 px-2 text-xs")}
            title={t("myBoard.hint")}
            aria-current={isHome ? "page" : undefined}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.button !== 0) {
                return;
              }
              e.preventDefault();
              if (myBoardLongConsumedRef.current) {
                myBoardLongConsumedRef.current = false;
                return;
              }
              onMyBoardInvert();
            }}
            onPointerDown={() => {
              clearMyBoardLongTimer();
              myBoardLongConsumedRef.current = false;
              myBoardLongTimerRef.current = window.setTimeout(() => {
                myBoardLongConsumedRef.current = true;
                onMyBoardComfort();
              }, 650);
            }}
            onPointerUp={clearMyBoardLongTimer}
            onPointerLeave={clearMyBoardLongTimer}
            onPointerCancel={clearMyBoardLongTimer}
          >
            {t("nav.myBoard")}
          </Link>
          <LanguagePicker
            className={`${navLinkClass(false)} h-9 w-9 shrink-0 gap-0 p-0 shadow-md`}
            labelAria={t("locale.title")}
            labelTitle={t("locale.title")}
            dark={dark}
            ivory={ivory}
          />
          <button
            type="button"
            onClick={() => {
              void onNewDocument?.();
            }}
            className={`${navLinkClass(false)} h-9 w-9 shrink-0 gap-0 p-0 shadow-md`}
            title={t("nav.newDoc")}
            aria-label={t("nav.newDoc")}
          >
            <Plus className="h-5 w-5" strokeWidth={ICON} aria-hidden />
          </button>
          <button
            type="button"
            onClick={(e) => toggleNavMore(e.currentTarget)}
            className={`${navLinkClass(false)} h-9 w-9 shrink-0 gap-0 p-0 shadow-md`}
            title={t("nav.more")}
            aria-label={t("nav.more")}
            aria-expanded={navMoreOpen}
            aria-haspopup="menu"
          >
            <List className="h-4 w-4" strokeWidth={ICON} aria-hidden />
          </button>
          <button
            type="button"
            onClick={openLibrary}
            className={`${navLinkClass(isLibrary)} h-9 w-9 shrink-0 gap-0 p-0 shadow-md`}
            title={t("nav.library")}
            aria-label={t("nav.library")}
          >
            <FolderOpen className="h-4 w-4" strokeWidth={ICON} aria-hidden />
          </button>
          <button
            type="button"
            disabled={!canUndo}
            onClick={() => onUndo()}
            className={`${navLinkClass(false)} h-9 w-9 shrink-0 gap-0 p-0 shadow-md disabled:cursor-not-allowed disabled:opacity-40`}
            title={t("nav.undo")}
            aria-label={t("nav.undo")}
          >
            <Undo2 className="h-4 w-4" strokeWidth={ICON} aria-hidden />
          </button>
        </div>
        <div className="flex min-w-0 justify-end self-center">
          {participantStatusPill}
        </div>
        </div>
          </div>
        </div>
      </div>

      <header
        className={cn(
          "fixed inset-x-0 top-0 z-[70] hidden backdrop-blur sm:block",
          ivory ? "border-b border-stone-200/80 bg-[#ebe6d8]/95" : dark ? "border-b border-zinc-800 bg-zinc-900/90" : "bg-zinc-100/90",
        )}
        aria-label={t("header.aria")}
      >
        <div
          className={cn(
            "mx-auto flex w-full min-w-0 justify-center px-2.5 sm:px-3",
            BOARD_OUTER_MAX_CLASS,
          )}
        >
          <div
            className={cn(
              "flex w-full min-w-0 flex-col overflow-visible pb-2 pt-2",
              boardContentWidthClass,
            )}
          >
          <div className="grid w-full min-w-0 grid-cols-[1fr_auto] items-center gap-2">
            <div className="flex min-w-0 max-w-full flex-nowrap items-center justify-start gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <Link
                href="/"
                className={cn(
                  myBoardChipClass(),
                  isHome && "ring-2 ring-zinc-400 ring-offset-2 ring-offset-transparent",
                )}
                title={t("myBoard.hint")}
                aria-current={isHome ? "page" : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.button !== 0) {
                    return;
                  }
                  e.preventDefault();
                  if (myBoardLongConsumedRef.current) {
                    myBoardLongConsumedRef.current = false;
                    return;
                  }
                  onMyBoardInvert();
                }}
                onPointerDown={() => {
                  clearMyBoardLongTimer();
                  myBoardLongConsumedRef.current = false;
                  myBoardLongTimerRef.current = window.setTimeout(() => {
                    myBoardLongConsumedRef.current = true;
                    onMyBoardComfort();
                  }, 650);
                }}
                onPointerUp={clearMyBoardLongTimer}
                onPointerLeave={clearMyBoardLongTimer}
                onPointerCancel={clearMyBoardLongTimer}
              >
                {t("nav.myBoard")}
              </Link>
              <LanguagePicker
                className={`${navLinkClass(false)} h-9 w-9 shrink-0 gap-0 p-0 shadow-md`}
                labelAria={t("locale.title")}
                labelTitle={t("locale.title")}
                dark={dark}
                ivory={ivory}
              />
              <button
                type="button"
                onClick={() => {
                  void onNewDocument?.();
                }}
                className={`${navLinkClass(false)} h-9 w-9 shrink-0 gap-0 p-0 shadow-md`}
                title={t("nav.newDoc")}
                aria-label={t("nav.newDoc")}
              >
                <Plus className="h-5 w-5" strokeWidth={ICON} aria-hidden />
              </button>
              <button
                type="button"
                onClick={(e) => toggleNavMore(e.currentTarget)}
                className={`${navLinkClass(false)} h-9 w-9 shrink-0 gap-0 p-0 shadow-md`}
                title={t("nav.more")}
                aria-label={t("nav.more")}
                aria-expanded={navMoreOpen}
                aria-haspopup="menu"
              >
                <List className="h-4 w-4" strokeWidth={ICON} aria-hidden />
              </button>
              <button
                type="button"
                onClick={openLibrary}
                className={`${navLinkClass(isLibrary)} h-9 w-9 shrink-0 gap-0 p-0 shadow-md`}
                title={t("nav.library")}
                aria-label={t("nav.library")}
                aria-pressed={isLibrary}
              >
                <FolderOpen className="h-4 w-4" strokeWidth={ICON} aria-hidden />
              </button>
              <button
                type="button"
                disabled={!canUndo}
                onClick={() => onUndo()}
                className={`${navLinkClass(false)} h-9 w-9 shrink-0 gap-0 p-0 shadow-md disabled:cursor-not-allowed disabled:opacity-40`}
                title={t("nav.undo")}
                aria-label={t("nav.undo")}
              >
                <Undo2 className="h-4 w-4" strokeWidth={ICON} aria-hidden />
              </button>
            </div>
            <div className="flex min-w-0 items-center justify-end self-center">
              {participantStatusPill}
            </div>
          </div>
          </div>
        </div>
      </header>

      {navMoreOpen && navMorePos ? (
        <div
          id="nav-console-more-menu"
          role="menu"
          aria-label={t("nav.ariaMore")}
          className={navMoreMenuSurface}
          style={{
            maxHeight: `calc(100dvh - ${navMorePos.top + 8}px)`,
            top: navMorePos.top,
            left: navMorePos.left,
            width: NAV_MORE_MENU_W,
          }}
        >
          <div className="flex flex-col gap-0.5 px-1.5">
            {roomRole==="owner"&&<button
              type="button"
              role="menuitem"
              onClick={() => {
                closeNavMore();
                setSharePanelOpen(true);
              }}
              className={navMoreRow}
            >
              <Share2 className="h-4 w-4 shrink-0" strokeWidth={ICON} aria-hidden />
              <span>{t("action.share")}</span>
            </button>}
            <Link
              href="/privacy"
              role="menuitem"
              onClick={() => closeNavMore()}
              className={navMoreRowLink}
            >
              <CircleAlert className="h-4 w-4 shrink-0" strokeWidth={ICON} aria-hidden />
              <span>{t("action.privacy")}</span>
            </Link>
            <Link href="/terms" role="menuitem" onClick={closeNavMore} className={navMoreRowLink}><List className="h-4 w-4 shrink-0" strokeWidth={ICON}/><span>{t("terms.title")}</span></Link>
            <button type="button" role="menuitem" className={cn(navMoreRow,"disabled:opacity-50")}
              disabled={isProcessing||isSavingToDrawings||updateStatus==="checking"||updateStatus==="saving"}
              onClick={()=>void runAppUpdate()}>
              <RefreshCw className={cn("h-4 w-4 shrink-0", (updateStatus==="checking"||updateStatus==="saving")&&"animate-spin")} strokeWidth={ICON} aria-hidden/>
              <span>{t("update.action")}</span>
            </button>
            {updateStatus!=="idle"&&<p role="status" data-testid="app-update-status" className="px-2 py-1 text-xs opacity-80">{t("update."+updateStatus)}</p>}
            <div className={cn("my-1 h-px shrink-0", navMoreDivider)} aria-hidden />


            {roomRole==="owner"?<>
            <div className="relative w-full px-0.5" ref={saveGroupRef}>
              <button
                type="button"
                onClick={handleMainSaveClick}
                disabled={isSavingToDrawings}
                className={cn(
                  saveMenuRowClass(saveNameOpen),
                  saveSuccessFlash &&
                    !isSavingToDrawings &&
                    (dark
                      ? "bg-emerald-900/60 text-emerald-300"
                      : ivory
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-emerald-100 text-emerald-700"),
                )}
                title={t("action.saveHint")}
                aria-expanded={saveNameOpen}
                aria-controls={saveNameOpen ? popoverId : undefined}
                aria-label={t("action.saveHint")}
              >
                {isSavingToDrawings ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" strokeWidth={ICON} aria-hidden />
                ) : (
                  <Save className="h-4 w-4 shrink-0" strokeWidth={ICON} aria-hidden />
                )}
                <span>{t("action.save")}</span>
              </button>
              {saveNameOpen && !isSavingToDrawings ? (
                <div
                  id={popoverId}
                  className={saveNamePopoverClass}
                  role="region"
                  aria-label={t("form.workName")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleConfirmSave();
                    }
                  }}
                >
                  <label className={cn("block text-xs font-medium", formLabelClass)} htmlFor={`${popoverId}-input`}>
                    {t("form.workName")}
                  </label>
                  <div className="mt-1 flex items-center gap-1.5">
                    <input
                      id={`${popoverId}-input`}
                      className={workNameInputClass}
                      value={workName}
                      onChange={(e) => setWorkName(e.target.value)}
                      placeholder={defaultWorkName}
                      maxLength={120}
                      autoFocus
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      onClick={handleConfirmSave}
                      className={saveConfirmIconBtn}
                      title={t("form.confirm")}
                      aria-label={t("form.confirmSave")}
                    >
                      <Save className="h-4 w-4" strokeWidth={ICON} aria-hidden />
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
            <div className="flex w-full flex-col gap-0.5 px-0.5" role="group" aria-label={t("export.aria")}>
              <button
                type="button"
                role="menuitem"
                className={navMoreRow}
                title={t("export.png")}
                aria-label={t("export.png")}
                onClick={() => {
                  closeNavMore();
                  void openFileAction("png","download");
                }}
              >
                <Download className="h-4 w-4 shrink-0" strokeWidth={ICON} aria-hidden />
                <span>{t("export.png")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={navMoreRow}
                title={t("export.jpg")}
                aria-label={t("export.jpg")}
                onClick={() => {
                  closeNavMore();
                  void openFileAction("jpeg","download");
                }}
              >
                <Download className="h-4 w-4 shrink-0" strokeWidth={ICON} aria-hidden />
                <span>{t("export.jpg")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={navMoreRow}
                title={t("export.pdf")}
                aria-label={t("export.pdf")}
                onClick={() => {
                  closeNavMore();
                  void openFileAction("pdf","download");
                }}
              >
                <Download className="h-4 w-4 shrink-0" strokeWidth={ICON} aria-hidden />
                <span>{t("export.pdf")}</span>
              </button>
              <button type="button" role="menuitem" className={navMoreRow}
                onClick={() => { closeNavMore(); void openFileAction("myboard","download"); }}>
                <Download className="h-4 w-4 shrink-0" strokeWidth={ICON} aria-hidden />
                <span>{t("project.export")}</span>
              </button>
              <button type="button" role="menuitem" className={navMoreRow}
                onClick={() => { closeNavMore(); onImportProject(); }}>
                <span>{t("project.import")}</span>
              </button>
            </div></>:<p className="px-2 py-2 text-xs opacity-75">{t("invite.ownerSave")}</p>}
            {roomRole!=="viewer"&&<button type="button" role="menuitem" disabled={!canRedo} className={cn(navMoreRow,"disabled:opacity-40")} onClick={()=>{closeNavMore();onRedo();}}>{t("nav.redo")}</button>}
          </div>
        </div>
      ) : null}

      {sharePanelOpen ? (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4"
          role="presentation"
        >
          <button
            type="button"
            className="absolute inset-0 cursor-default bg-black/50 backdrop-blur-[2px]"
            aria-label={t("dialog.closeBg")}
            onClick={() => setSharePanelOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={sharePanelTitleId}
            className={shareDialogSurface}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h2 id={sharePanelTitleId} className={cn("text-lg font-semibold", shareDialogTitle)}>
                {t("share.title")}
              </h2>
              <button
                type="button"
                onClick={() => setSharePanelOpen(false)}
                className={shareCloseBtn}
                title={t("dialog.close")}
                aria-label={t("dialog.close")}
              >
                <X className="h-4 w-4" strokeWidth={ICON} aria-hidden />
              </button>
            </div>
            <div className="mt-3 space-y-2">
              <p className={cn("text-sm font-medium",shareDialogTitle)}>{t("file.shareFormat")}</p>
              <div className="flex flex-wrap gap-2">{DOCUMENT_FILE_FORMATS.map(format=><button key={format} type="button" className={shareDoneBtn} onClick={()=>{setSharePanelOpen(false);void openFileAction(format,"share");}}>{FORMAT_LABEL[format]}</button>)}</div>
            </div>
            <p className={cn("mt-3 text-sm", shareDialogMuted)}>{t("share.body")}</p>

            <div className="mt-4 space-y-4">
              <div>
                <p className={cn("text-xs font-medium", shareFieldLabel)}>{t("share.roomLabel")}</p>
                <p className={cn("mt-1 break-all font-mono text-sm", shareMono)}>{collabRoomId}</p>
                <button
                  type="button"
                  onClick={() => void copyRoomIdToClipboard()}
                  className={shareCopyBtn}
                >
                  {t("share.copyRoom")}
                </button>
              </div>
              <div>
                <p className={cn("text-xs font-medium", shareFieldLabel)}>{t("share.inviteLabel")}</p>
                <p
                  className={cn(
                    "mt-1 max-h-24 overflow-y-auto break-all font-mono text-xs leading-relaxed",
                    shareMonoSm,
                  )}
                >
                  {buildRoomInviteUrl() ?? "—"}
                </p>
                <button
                  type="button"
                  onClick={() => void copyInviteUrlToClipboard()}
                  disabled={!buildRoomInviteUrl()}
                  className={cn(shareCopyBtn, "disabled:cursor-not-allowed disabled:opacity-40")}
                >
                  {t("share.copyLink")}
                </button>
                <button type="button" className={shareCopyBtn} disabled={!buildRoomInviteUrl()}
                  onClick={async () => {
                    const invite = buildRoomInviteUrl();
                    if (!invite) return;
                    try {
                      const { toDataURL } = await import("qrcode");
                      const data = await toDataURL(invite, { width: 220, margin: 4, errorCorrectionLevel: "M" });
                      setQrCode({ invite, data });
                    } catch (err) {
                      console.warn("QR generation failed", err);
                      onBackgroundNetworkError?.();
                    }
                  }}>{t("share.qr")}</button>
                {qrCode?.invite === buildRoomInviteUrl() && qrCode ? (
                  <img src={qrCode.data} alt={t("share.qr")} width={220} height={220} className="mx-auto mt-2 max-w-full rounded bg-white" />
                ) : null}

              </div>
            </div>

            {roomFull ? (
              <p
                className={cn(
                  "mt-3 text-xs font-medium",
                  dark ? "text-amber-300" : ivory ? "text-amber-800" : "text-amber-700",
                )}
              >
                {t("share.roomFull", { max: maxRoomParticipants })}
              </p>
            ) : null}

            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={async () => {
                  const ok = await runSystemShare();
                  if (ok) {
                    setSharePanelOpen(false);
                  }
                }}
                className={shareNativeBtn}
              >
                {t("share.native")}
              </button>
              <button type="button" onClick={openEmailInvite} className={shareDoneBtn}>
                Email
              </button>
              <button type="button" onClick={() => setSharePanelOpen(false)} className={shareDoneBtn}>
                {t("share.done")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {fileAction&&<FileActionDialog {...fileAction} onClose={closeFileAction} dark={dark} ivory={ivory}/>}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={onFileChange}
        className="hidden"
      />
    </>
  );
}
