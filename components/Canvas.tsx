"use client";

import { type ChangeEvent, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import * as fabric from "fabric";
import { supabase } from "../utils/supabaseClient";
import {
  type CanvasSnapshot,
  createDrawing,
  deleteDrawingById,
  getDrawingById,
  getLatestDrawingByRoom,
  updateDrawing,
} from "../utils/drawingsApi";
import {
  assertImageJsonUsesRemoteSrcOnly,
  getMinDocumentHeightForWidth,
  insertImageFromFile,
  patchImageLayerForLoad,
  prepareImageLayerForSnapshot,
  SNAPSHOT_IMAGE_PROPS,
} from "../utils/canvasLogic";
import {
  buildSnapshotFromObjectRows,
  normalizeSnapshotByFabricType,
} from "../utils/snapshotLayerRouting";
import { freshBoardIdentity, makePortableBoard, validatePortableBoard, projectObjects, MAX_PROJECT_BYTES } from "../utils/portableBoard";
import { importPdfSnapshot } from "../utils/pdfImport";
import { shapePath, isShapeTool, type ShapeTool } from "../utils/shapePath";
import { makeShapeModel, SHAPE_MODEL_KEY } from "../utils/shapeModel";
import { ShapeHandles } from "./ShapeHandles";
import { newOwnedRoom,type RoomRole } from "../utils/roomAccess";
import { planPdfPages } from "../utils/pdfPages";
import { STORAGE_PATH_KEY } from "../utils/imageStorage";
import {
  getLocalCanvasSnapshot,
  putLocalCanvasSnapshot,
} from "../utils/localCanvasStore";
import { v4 as uuidv4 } from "uuid";
import {
  db,
  pushChanges,
  pushChangesDebounced,
  fetchCanvasObjectsFromSupabase,
  getLocalCanvasObjectsByDrawingId,
  reconcileLocalCanvasObjectsFromSnapshot,
  replaceDrawingCanvasObjectsLocal,
  upsertCanvasObjectLocal,
  upsertProjectLocal,
} from "../lib/db";
import { MAX_ROOM_PARTICIPANTS, useRoomCollaboration } from "../hooks/useCollaboration";
import { useOfflineSync } from "../hooks/useOfflineSync";
import { cn } from "../utils/cn";
import { getSmartPosition } from "../utils/textSmartPosition";
import { useLocale } from "../contexts/LocaleContext";
import { useAppearance } from "../contexts/AppearanceContext";
import { useSavedWorksRefresh } from "../contexts/SavedWorksRefreshContext";
import StudioConsole, {
  STUDIO_CONSOLE_HEIGHT_PX,
  STUDIO_CONSOLE_MOBILE_HEADER_PX,
  type BoardExportFormat,
  type TextSizeOption,
  type TextFontOption,
  type Tool,
} from "./StudioConsole";
import {
  BOARD_CONTENT_WIDTH_CLASS,
  BOARD_OUTER_MAX_CLASS,
  BOARD_WIDTH_CLASS,
} from "../lib/boardLayout";
import { boardChromeFromAppearance } from "../lib/boardTheme";

export {
  BOARD_CONTENT_WIDTH_CLASS,
  BOARD_OUTER_MAX_CLASS,
  BOARD_WIDTH_CLASS,
} from "../lib/boardLayout";

type FabricWithEraser = typeof fabric & {
  EraserBrush?: new (canvas: fabric.Canvas) => fabric.BaseBrush;
};

const TEXT_HORIZONTAL_PADDING = 14;
const TEXT_MIN_LEFT = 20;
const TEXT_RIGHT_GUTTER = 20;
const TEXT_MIN_TOP = 20;
const DEFAULT_PENCIL_COLOR = "#0000FF";
const DEFAULT_PENCIL_WIDTH = 3 as const;
const DEFAULT_TEXT_SIZE: TextSizeOption = 14;
const FORCE_EDIT_KEY = "mbForceEdit";
const DOCUMENT_BOTTOM_PADDING = 24;
const MOBILE_VISIBLE_LOGICAL_WIDTH = 320;
const A4_LOGICAL_WIDTH = MOBILE_VISIBLE_LOGICAL_WIDTH * 3;
const DOCUMENT_RIGHT_PADDING = 32;
const SAVE_DEBOUNCE_MS = 800;
const OFFLINE_AUTOSAVE_MS = 30_000;
const OBJECT_UPDATED_AT_KEY = "mbUpdatedAt";
const AUTOSAVE_DRAFT_MS = 30_000;
const PREVIEW_SNAPSHOT_MS = 5 * 60_000;
const DRAFT_GRACE_MS = 30 * 24 * 60 * 60_000;
const DRAFT_EXPIRES_AT_KEY = "myboard_draft_expires_at";
const DRAFT_ROW_ID_KEY = "myboard_draft_row_id";
const TEXT_KEYBOARD_BOUND_ATTR = "data-myboard-text-keys";

/** Ключ, чтобы не вешать на один IText два `changed` с размером. */
const ITEXT_SIZE_LISTENER = "__myboardITextSizeRange";
const TEXT_UI_BOUND_KEY = "__myboardTextUiBound";

/**
 * В `now` — диапазон [start, end) вставки или заменённого куска относительно `lastText`
 * (содержимое до события `changed`). `selectionEnd` — позиция курсора после ввода.
 */
function findFontSizeApplyRange(
  lastText: string,
  now: string,
  selectionEnd: number,
): { start: number; end: number } | null {
  if (now === lastText) {
    return null;
  }
  if (now.length > lastText.length) {
    const d = now.length - lastText.length;
    const start = selectionEnd - d;
    if (start >= 0 && d > 0) {
      return { start, end: selectionEnd };
    }
    return null;
  }
  const pl = lastText.length;
  const nl = now.length;
  let l = 0;
  while (l < pl && l < nl && lastText[l] === now[l]) {
    l++;
  }
  let r0 = pl;
  let r1 = nl;
  while (r0 > l && r1 > l && lastText[r0 - 1] === now[r1 - 1]) {
    r0--;
    r1--;
  }
  if (l < r1) {
    return { start: l, end: r1 };
  }
  return null;
}

type CanvasProps = {
  selectedDrawingId?: string | null;
  roomRole: RoomRole;
};

type EditableTextObject = fabric.IText | fabric.Textbox;

export default function Canvas({ selectedDrawingId = null,roomRole }: CanvasProps) {
  const isOwner=roomRole==="owner",canEdit=roomRole!=="viewer";
  const boardContainerRef = useRef<HTMLDivElement | null>(null);
  const documentViewportRef = useRef<HTMLDivElement | null>(null);
  const panDragRef = useRef<{ id:number; x:number; y:number; left:number; top:number } | null>(null);
  const textWrapWidthsRef = useRef(new WeakMap<fabric.Textbox,number>());
  const getVisibleTextFrame = (canvas: fabric.Canvas, x:number, y:number) => {
    const board = boardContainerRef.current;
    const viewport = documentViewportRef.current;
    const width = canvas.getWidth(), height = canvas.getHeight();
    const bounds = board?.getBoundingClientRect(), view = viewport?.getBoundingClientRect();
    const scale = bounds && board && board.clientWidth>0 ? width / board.clientWidth : 1;
    const ox = (bounds?.left ?? 0)+(board?.clientLeft ?? 0), oy = (bounds?.top ?? 0)+(board?.clientTop ?? 0);
    const vLeft = bounds&&view ? Math.max(0,(view.left-ox)*scale) : 0;
    const vRight = bounds&&view ? Math.min(width,(view.right-ox)*scale) : width;
    const vTop = bounds&&view ? Math.max(0,(view.top-oy)*scale) : 0;
    const vBottom = bounds&&view ? Math.min(height,(view.bottom-oy)*scale) : height;
    const leftLimit = Math.min(width-40,Math.max(TEXT_MIN_LEFT,vLeft+12));
    const rightLimit = Math.max(leftLimit+20,Math.min(width-TEXT_RIGHT_GUTTER,vRight-12));
    const minWidth = Math.min(120,rightLimit-leftLimit);
    const left = Math.max(leftLimit,Math.min(x,rightLimit-minWidth));
    const top = Math.max(TEXT_MIN_TOP,vTop+12,Math.min(y,Math.max(vTop+12,vBottom-40)));
    return {left,top,width:Math.max(20,Math.floor(rightLimit-left))};
  };
  const shapePreviewSvgRef = useRef<SVGSVGElement | null>(null);
  const shapePreviewPathRef = useRef<SVGPathElement | null>(null);
  const imgCanvasElementRef = useRef<HTMLCanvasElement | null>(null);
  const textCanvasElementRef = useRef<HTMLCanvasElement | null>(null);
  const drawCanvasElementRef = useRef<HTMLCanvasElement | null>(null);
  const imgCanvasRef = useRef<fabric.Canvas | null>(null);
  const textCanvasRef = useRef<fabric.Canvas | null>(null);
  const drawCanvasRef = useRef<fabric.Canvas | null>(null);
  const lastTextObjectRef = useRef<EditableTextObject | null>(null);
  const lastTextClickPointRef = useRef<{ x: number; y: number } | null>(null);
  const lastTextClickTargetRef = useRef<EditableTextObject | null>(null);
  const lastInsertedImageRef = useRef<fabric.FabricImage | null>(null);
  const recalcDocumentHeightRef = useRef<(() => void) | null>(null);
  const requestSaveRef = useRef<(() => void) | null>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSavingRef = useRef(false);
  const isLoadingDrawingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeToolRef = useRef<Tool>("pencil");
  const isImageDeleteModeRef = useRef(false);
  const pencilColorRef = useRef<string>(DEFAULT_PENCIL_COLOR);
  const pencilWidthRef = useRef(3);
  const textFontSizeRef = useRef<TextSizeOption>(DEFAULT_TEXT_SIZE);
  const textFontFamilyRef = useRef<TextFontOption>("Arial");
  const textColorRef = useRef("#000000");
  const bindITextSizeOnTextChangeRef = useRef<(t: EditableTextObject) => void | null>(null);
  const pendingImageStorageDeletesRef = useRef<Set<string>>(new Set());
  const networkOpDepthRef = useRef(0);
  const draftSaveInFlightRef = useRef(false);
  const previewSaveInFlightRef = useRef(false);
  const draftRowIdRef = useRef<string | null>(null);
  const draftRoomIdRef = useRef<string | null>(null);
  const lastDraftSavedAtRef = useRef(0);
  const lastPreviewSavedAtRef = useRef(0);
  const didManualSaveRef = useRef(false);
  const [activeTool, setActiveTool] = useState<Tool>("pencil");
  const [pencilColor, setPencilColor] = useState<string>(DEFAULT_PENCIL_COLOR);
  const [pencilWidth, setPencilWidth] = useState<1 | 3 | 5>(DEFAULT_PENCIL_WIDTH);
  const [textFontSize, setTextFontSize] = useState<TextSizeOption>(DEFAULT_TEXT_SIZE);
  const [textFontFamily,setTextFontFamily] = useState<TextFontOption>("Arial");
  const [textColor,setTextColor] = useState("#000000");
  const [isImageDeleteMode, setIsImageDeleteMode] = useState(false);
  const [canvasHeight, setCanvasHeight] = useState(600);
  const [canvasDisplayWidth, setCanvasDisplayWidth] = useState<number | null>(null);
  const [isSavingToDrawings, setIsSavingToDrawings] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [networkErrorTick, setNetworkErrorTick] = useState(0);
  const [canvasesReady, setCanvasesReady] = useState(false);
  const [defaultWorkName, setDefaultWorkName] = useState("MyBoard");
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const projectInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const logicalBoardWidthRef = useRef(0);
  const [saveSuccessTick, setSaveSuccessTick] = useState(0);
  const { inputBcp47, isTextRtl, t } = useLocale();
  const textInputLocaleRef = useRef({ bcp47: inputBcp47, rtl: isTextRtl });
  const { appearance, setAppearance } = useAppearance();
  const { request: requestSavedWorksRefresh, publishCreated: publishSavedWorkCreated } =
    useSavedWorksRefresh();
  const undoStackRef = useRef<CanvasSnapshot[]>([]);
  const redoStackRef = useRef<CanvasSnapshot[]>([]);
  const suppressHistoryUntilRef = useRef(0);

  const { roomId: collabRoomId, roomFull, cursors, participants: collabParticipants } =
    useRoomCollaboration({
      enabled: true,
      role:roomRole,
      canvasesReady,
      isRestoringRef: isLoadingDrawingRef,
      imgCanvasRef,
      textCanvasRef,
      drawCanvasRef,
      boardContainerRef,
    });

  const router = useRouter();
  const searchParams = useSearchParams();
  const idFromUrl = searchParams.get("id") ?? searchParams.get("drawing");
  const drawingIdToLoad = isOwner ? selectedDrawingId ?? idFromUrl ?? null : null;
  // The URL's room and saved drawing have separate identities; no global "default".
  const canvasObjectsDrawingId = drawingIdToLoad ?? `draft:${collabRoomId}`;
  const localSnapshotId = canvasObjectsDrawingId;

  useEffect(() => {
    const check = () => setIsMobileViewport(window.matchMedia("(max-width: 639px)").matches);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  useEffect(() => {
    textInputLocaleRef.current = { bcp47: inputBcp47, rtl: isTextRtl };
  }, [inputBcp47, isTextRtl]);

  const applyTextLocaleToObject = (o: EditableTextObject) => {
    requestAnimationFrame(() => {
      const ta = o.hiddenTextarea;
      if (ta) {
        const sysLang = typeof navigator !== "undefined" ? navigator.language : "";
        ta.setAttribute("lang", textInputLocaleRef.current.bcp47 || sysLang || "en");
        ta.setAttribute("dir", textInputLocaleRef.current.rtl ? "rtl" : "ltr");
        ta.setAttribute("autocapitalize", "sentences");
        ta.setAttribute("autocomplete", "off");
        ta.setAttribute("autocorrect", "on");
        ta.setAttribute("spellcheck", "true");
        ta.style.fontSize = "16px";
      }
    });
  };

  const bindTextKeyboardShortcuts = (o: EditableTextObject) => {
    requestAnimationFrame(() => {
      const ta = o.hiddenTextarea;
      if (!ta || ta.getAttribute(TEXT_KEYBOARD_BOUND_ATTR) === "1") {
        return;
      }
      ta.setAttribute(TEXT_KEYBOARD_BOUND_ATTR, "1");
      ta.addEventListener("keydown", (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "a") {
          ev.preventDefault();
          o.selectAll();
          return;
        }
        if (ev.key === "Enter" || ev.key === "Backspace" || ev.key === "Delete") {
          // Native Textbox behavior handles multiline + deletion.
        }
      });
    });
  };

  useEffect(() => {
    if (!canvasesReady) {
      return;
    }
    const textCanvas = textCanvasRef.current;
    if (!textCanvas) {
      return;
    }
    for (const o of textCanvas.getObjects()) {
      if (o instanceof fabric.IText || o instanceof fabric.Textbox) {
        applyTextLocaleToObject(o);
        bindTextKeyboardShortcuts(o);
      }
    }
  }, [inputBcp47, isTextRtl, canvasesReady]);

  useEffect(() => {
    draftRoomIdRef.current = `draft:${collabRoomId}`;
    draftRowIdRef.current = null;
  }, [collabRoomId]);

  const bumpNetworkError = useCallback(() => {
    setNetworkErrorTick((n) => n + 1);
  }, []);

  const beginNetworkOp = useCallback(() => {
    networkOpDepthRef.current += 1;
    if (networkOpDepthRef.current === 1) {
      setIsProcessing(true);
    }
  }, []);

  const endNetworkOp = useCallback(() => {
    networkOpDepthRef.current = Math.max(0, networkOpDepthRef.current - 1);
    if (networkOpDepthRef.current === 0) {
      setIsProcessing(false);
    }
  }, []);

  const snapshotFromCanvases = useCallback((
    imgCanvas: fabric.Canvas, textCanvas: fabric.Canvas, drawCanvas: fabric.Canvas,
  ): CanvasSnapshot => ({
    imgLayer: imgCanvas.toObject([...SNAPSHOT_IMAGE_PROPS, OBJECT_UPDATED_AT_KEY, "mbCollabId"]),
    textLayer: textCanvas.toObject([OBJECT_UPDATED_AT_KEY, "mbCollabId"]),
    drawLayer: drawCanvas.toObject([OBJECT_UPDATED_AT_KEY, "mbCollabId", SHAPE_MODEL_KEY]),
    canvasWidth: drawCanvas.getWidth(),
    canvasHeight: drawCanvas.getHeight(),
    savedAt: new Date().toISOString(),
  }), []);

  const buildDocumentSnapshot = useCallback(async (
    imgCanvas: fabric.Canvas, textCanvas: fabric.Canvas, drawCanvas: fabric.Canvas,
  ) => {
    // A local copy may contain embedded images. Cloud exports need durable URLs.
    const local = snapshotFromCanvases(imgCanvas, textCanvas, drawCanvas);
    await putLocalCanvasSnapshot(localSnapshotId, local, true);
    if (typeof navigator !== "undefined" && !navigator.onLine) return local;
    await prepareImageLayerForSnapshot(imgCanvas);
    const cloud = snapshotFromCanvases(imgCanvas, textCanvas, drawCanvas);
    assertImageJsonUsesRemoteSrcOnly(cloud.imgLayer as { objects?: unknown[] });
    return cloud;
  }, [localSnapshotId, snapshotFromCanvases]);

  const markObjectUpdatedAt = (obj: fabric.Object | null | undefined) => {
    if (!obj) {
      return;
    }
    obj.set(OBJECT_UPDATED_AT_KEY as keyof fabric.Object, Date.now() as never);
  };

  const persistSnapshotLocally = useCallback(async (
    snapshot: CanvasSnapshot, opts?: { pendingSync: boolean },
  ) => {
    if(!isOwner)return;
    await putLocalCanvasSnapshot(localSnapshotId, snapshot, opts?.pendingSync ?? false);
  }, [localSnapshotId,isOwner]);

  const persistToDexie = useCallback(async (snapshot: CanvasSnapshot, opts?: { myBoardReconcile?: boolean }) => {
    if (!drawingIdToLoad || opts?.myBoardReconcile === false) return;
    await reconcileLocalCanvasObjectsFromSnapshot(canvasObjectsDrawingId, snapshot);
    pushChangesDebounced();
  }, [canvasObjectsDrawingId, drawingIdToLoad]);

  const syncPendingLocalSnapshot = useCallback(async () => {
    // Keep offline data until the current board can upload any local images.
    if (!drawingIdToLoad) return;
    const img = imgCanvasRef.current, text = textCanvasRef.current, draw = drawCanvasRef.current;
    if (!img || !text || !draw || isLoadingDrawingRef.current) return;
    try {
      const local = await getLocalCanvasSnapshot(localSnapshotId);
      if (!local?.pendingSync || !navigator.onLine) return;
      const content = await buildDocumentSnapshot(img, text, draw);
      await updateDrawing({ id: drawingIdToLoad, content });
      await persistToDexie(content);
      await persistSnapshotLocally(content, { pendingSync: false });
    } catch (e) {
      console.warn("Snapshot sync failed; local copy retained", e);
      bumpNetworkError();
    }
  }, [drawingIdToLoad, localSnapshotId, buildDocumentSnapshot, persistSnapshotLocally, persistToDexie, bumpNetworkError]);

  const persistFabricObject = useCallback(
    async (layer: "img" | "text" | "draw", obj: fabric.Object | null | undefined) => {
      if (!drawingIdToLoad || !obj || isLoadingDrawingRef.current) {
        return;
      }
      const getFn = (obj as fabric.Object & { get?: (k: string) => unknown }).get;
      const setFn = (obj as fabric.Object & { set?: (k: string, v: unknown) => void }).set;
      const currentId = typeof getFn === "function" ? (getFn.call(obj, "mbCollabId") as string | undefined) : undefined;
      const objectId = (typeof currentId === "string" && currentId) || uuidv4();
      if (typeof setFn === "function" && (!currentId || currentId !== objectId)) {
        setFn.call(obj, "mbCollabId", objectId);
      }
      markObjectUpdatedAt(obj);

      const serialized =
        layer === "img"
          ? (obj.toObject([
              ...SNAPSHOT_IMAGE_PROPS,
              OBJECT_UPDATED_AT_KEY,
              "mbCollabId",
            ]) as Record<string, unknown>)
          : (obj.toObject([
              OBJECT_UPDATED_AT_KEY,
              "mbCollabId",
              ...(layer === "text" ? [FORCE_EDIT_KEY] : layer === "draw" ? [SHAPE_MODEL_KEY] : []),
            ]) as Record<string, unknown>);

      const drawingId = canvasObjectsDrawingId;
      const rowId = `${drawingId}:${objectId}`;
      const t = Date.now();

      console.log("[save:canvas] persistFabricObject", {
        layer,
        rowId,
        objectId,
        drawingId,
      });
      await upsertCanvasObjectLocal(
        {
          id: rowId,
          drawing_id: drawingId,
          object_id: objectId,
          layer,
          fabric_json: serialized,
          last_updated: t,
          sync_status: "pending",
        },
        "persistFabricObject",
      );
      console.log("[save:canvas] persistFabricObject: Dexie put done, scheduling push");
      pushChangesDebounced();
    },
    [canvasObjectsDrawingId, drawingIdToLoad],
  );

  const syncOfflineChanges = useCallback(async () => {
    try {
      await pushChanges();
    } catch (e) {
      console.warn("pushChanges failed:", e);
    }
  }, []);

  const ensureObjectUuid = (obj: fabric.Object | null | undefined) => {
    if (!obj) {
      return;
    }
    const getFn = (obj as fabric.Object & { get?: (k: string) => unknown }).get;
    const setFn = (obj as fabric.Object & { set?: (k: string, v: unknown) => void }).set;
    const current = typeof getFn === "function" ? (getFn.call(obj, "mbCollabId") as string | undefined) : undefined;
    if (typeof current === "string" && current.length > 0) {
      return;
    }
    if (typeof setFn === "function") {
      setFn.call(obj, "mbCollabId", uuidv4());
    }
  };

  const renderPreviewBlob = (
    imgCanvas: fabric.Canvas,
    textCanvas: fabric.Canvas,
    drawCanvas: fabric.Canvas,
  ): Promise<Blob> =>
    new Promise((resolve, reject) => {
      const width = drawCanvas.getWidth();
      const height = drawCanvas.getHeight();
      const exportCanvas = document.createElement("canvas");
      exportCanvas.width = width;
      exportCanvas.height = height;
      const context = exportCanvas.getContext("2d");
      if (!context) {
        reject(new Error("Cannot create 2d context for preview"));
        return;
      }
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(imgCanvas.lowerCanvasEl, 0, 0, width, height);
      context.drawImage(textCanvas.lowerCanvasEl, 0, 0, width, height);
      context.drawImage(drawCanvas.lowerCanvasEl, 0, 0, width, height);
      exportCanvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error("Failed to export preview blob"));
          return;
        }
        resolve(blob);
      }, "image/png");
    });

  const saveDraftSnapshot = useCallback(
    async (opts?: { forcePreview?: boolean }) => {
      const imgCanvas = imgCanvasRef.current;
      const textCanvas = textCanvasRef.current;
      const drawCanvas = drawCanvasRef.current;
      const draftRoom = draftRoomIdRef.current;
      if (!isOwner || drawingIdToLoad || !imgCanvas || !textCanvas || !drawCanvas || !draftRoom) {
        return;
      }
      if (!navigator.onLine || ![imgCanvas, textCanvas, drawCanvas].some(c => c.getObjects().length)) return;
      if (draftSaveInFlightRef.current) {
        return;
      }
      draftSaveInFlightRef.current = true;
      beginNetworkOp();
      try {
        const content = await buildDocumentSnapshot(imgCanvas, textCanvas, drawCanvas);
        const now = Date.now();
        const shouldUpdatePreview =
          opts?.forcePreview === true ||
          now - lastPreviewSavedAtRef.current >= PREVIEW_SNAPSHOT_MS;

        let previewUrl: string | null | undefined;
        if (shouldUpdatePreview && !previewSaveInFlightRef.current) {
          previewSaveInFlightRef.current = true;
          try {
            const previewBlob = await renderPreviewBlob(imgCanvas, textCanvas, drawCanvas);
            const path = `previews/draft-${draftRoom.replace(/[^a-zA-Z0-9:_-]/g, "")}.png`;
            const { error: uploadError } = await supabase.storage
              .from("images")
              .upload(path, previewBlob, {
                contentType: "image/png",
                cacheControl: "60",
                upsert: true,
              });
            if (!uploadError) {
              const { data } = supabase.storage.from("images").getPublicUrl(path);
              previewUrl = data.publicUrl;
              lastPreviewSavedAtRef.current = now;
            } else {
              console.warn("Draft preview upload failed:", uploadError);
            }
          } finally {
            previewSaveInFlightRef.current = false;
          }
        }

        const name = `${defaultWorkName || "MyBoard"} (${t("library.localDraft")})`;
        const existingId = draftRowIdRef.current;
        if (existingId) {
          const updated = await updateDrawing({
            id: existingId,
            name,
            content,
            ...(previewUrl !== undefined ? { previewUrl } : {}),
            roomId: draftRoom,
          });
          draftRowIdRef.current = updated.id;
        } else {
          const latest = await getLatestDrawingByRoom(draftRoom);
          if (latest) {
            const updated = await updateDrawing({
              id: latest.id,
              name,
              content,
              ...(previewUrl !== undefined ? { previewUrl } : {}),
              roomId: draftRoom,
            });
            draftRowIdRef.current = updated.id;
          } else {
            const created = await createDrawing({
              name,
              content,
              previewUrl: previewUrl ?? null,
              roomId: draftRoom,
            });
            draftRowIdRef.current = created.id;
          }
        }
        lastDraftSavedAtRef.current = now;
        localStorage.setItem(DRAFT_EXPIRES_AT_KEY, String(now + DRAFT_GRACE_MS));
        if (draftRowIdRef.current) {
          localStorage.setItem(DRAFT_ROW_ID_KEY, draftRowIdRef.current);
        }
      } catch (e) {
        console.warn("Draft autosave failed:", e);
        bumpNetworkError();
      } finally {
        endNetworkOp();
        draftSaveInFlightRef.current = false;
      }
    },
    [buildDocumentSnapshot, bumpNetworkError, defaultWorkName, drawingIdToLoad,isOwner],
  );

  const setTextEditingVisuals = (text: EditableTextObject) => {
    const fill = (typeof text.fill === "string" && text.fill ? text.fill : "#000000") as string;
    /** Без `fontSize`: размеры остаются по символам (`styles` / ref на объекте), иначе затирается микст-набор. */
    text.set({
      fill,
      backgroundColor: "rgba(255,255,255,0.25)",
      padding: TEXT_HORIZONTAL_PADDING,
      borderColor: "rgba(255, 80, 80, 0.35)",
      editingBorderColor: "rgba(255, 80, 80, 0.55)",
      cursorColor: fill,
      selectionColor: "rgba(255, 80, 80, 0.15)",
      shadow: new fabric.Shadow({
        color: "rgba(255,255,255,0.8)",
        blur: 1,
        offsetX: 0,
        offsetY: 0,
      }),
    });
  };

  const setTextIdleVisuals = (text: EditableTextObject) => {
    const fill = (typeof text.fill === "string" && text.fill ? text.fill : "#000000") as string;
    text.set({
      fill,
      backgroundColor: "rgba(255,255,255,0.25)",
      padding: TEXT_HORIZONTAL_PADDING,
      borderColor: "rgba(0,0,0,0)",
      editingBorderColor: "rgba(0,0,0,0)",
      shadow: null,
    });
  };

  /**
   * На каждом `changed` применяет `textFontSizeRef` к только что вставленному / заменённому
   * фрагменту (в т.ч. в середине абзаца), не трогая остальной текст.
   */
  const bindITextSizeOnTextChange = (t: EditableTextObject) => {
    const rec = t as unknown as Record<string, boolean>;
    if (rec[ITEXT_SIZE_LISTENER]) {
      return;
    }
    rec[ITEXT_SIZE_LISTENER] = true;
    let lastText = typeof t.text === "string" ? t.text : "";
    t.on("changed", () => {
      const textCanvas = textCanvasRef.current;
      if (isLoadingDrawingRef.current) {
        lastText = typeof t.text === "string" ? t.text : "";
        return;
      }
      const now = typeof t.text === "string" ? t.text : "";
      const cursorAfter = t.selectionStart ?? 0;
      const range = findFontSizeApplyRange(lastText, now, cursorAfter);
      if (range && range.end > range.start) {
        t.setSelectionStyles(
          { fontSize: textFontSizeRef.current },
          range.start,
          range.end,
        );
        t.initDimensions();
        setTextEditingVisuals(t);
      }
      lastText = now;
      if (textCanvas) {
        textCanvas.requestRenderAll();
      }
      recalcDocumentHeightRef.current?.();
      requestSaveRef.current?.();
    });
  };
  bindITextSizeOnTextChangeRef.current = bindITextSizeOnTextChange;

  const ensureTextUiBound = (t: EditableTextObject) => {
    const rec = t as unknown as Record<string, unknown>;
    if (rec[TEXT_UI_BOUND_KEY]) {
      return;
    }
    rec[TEXT_UI_BOUND_KEY] = true;

    bindITextSizeOnTextChange(t);
    t.hiddenTextareaContainer = documentViewportRef.current?.parentElement ?? undefined;
    setTextIdleVisuals(t);

    t.on("editing:entered", () => {
      if (t.originX !== "left" || t.originY !== "top") {
        const p = t.getPositionByOrigin("left","top");
        t.set({originX:"left",originY:"top",left:Math.max(TEXT_MIN_LEFT,p.x),top:Math.max(TEXT_MIN_TOP,p.y)});
        t.setCoords();
      }
      if (t instanceof fabric.Textbox) textWrapWidthsRef.current.set(t,Math.max(20,t.width ?? 20));
      setTextEditingVisuals(t);
      applyTextLocaleToObject(t);
      bindTextKeyboardShortcuts(t);
      const textCanvas = textCanvasRef.current;
      textCanvas?.requestRenderAll();
      recalcDocumentHeightRef.current?.();
      requestSaveRef.current?.();
      t.hiddenTextarea?.focus({preventScroll:true});
    });

    t.on("editing:exited", () => {
      setTextIdleVisuals(t);
      const textCanvas = textCanvasRef.current;
      textCanvas?.requestRenderAll();
      recalcDocumentHeightRef.current?.();
      requestSaveRef.current?.();
    });
  };

  const getEditableTextTarget = (): EditableTextObject | null => {
    const textCanvas = textCanvasRef.current;
    if (!textCanvas) {
      return null;
    }

    const active = textCanvas.getActiveObject();
    if (active instanceof fabric.IText || active instanceof fabric.Textbox) {
      return active;
    }

    if (lastTextObjectRef.current && textCanvas.getObjects().includes(lastTextObjectRef.current)) {
      return lastTextObjectRef.current;
    }

    return (
      textCanvas
        .getObjects()
        .filter((o): o is EditableTextObject => o instanceof fabric.IText || o instanceof fabric.Textbox)
        .at(-1) ?? null
    );
  };

  const autoEnterTextEditing = (): EditableTextObject | null => {
    const textCanvas = textCanvasRef.current;
    if (!textCanvas) {
      return null;
    }
    const target = getEditableTextTarget();
    if (!target) {
      return null;
    }
    ensureTextUiBound(target);
    lastTextObjectRef.current = target;

    textCanvas.setActiveObject(target);
    if (!target.isEditing) {
      target.enterEditing();
    }
    try {
      const len = typeof target.text === "string" ? target.text.length : 0;
      target.hiddenTextarea?.setSelectionRange(len, len);
    } catch {
      // ignore
    }
    target.hiddenTextarea?.focus({preventScroll:true});
    if (target.isEditing) {
      setTextEditingVisuals(target);
    }
    textCanvas.requestRenderAll();
    return target;
  };

  /**
   * Смена кегля через `setSelectionStyles` (Fabric): выделение — на весь range;
   * свернутый курсор — стиль в точке [s, s+1) для след. ввода. Затем `initDimensions` и сохранение
   * полного JSON объекта (persist + `changed` для согласованности с Realtime/Supabase).
   */
  const handleFontSizeChange = (size: number) => {
    const next: TextSizeOption =
      size === 10 || size === 14 || size === 18
        ? size
        : ([10, 14, 18] as const).reduce((a, b) => (Math.abs(b - size) < Math.abs(a - size) ? b : a));
    setTextFontSize(next);
    textFontSizeRef.current = next;

    setIsImageDeleteMode(false);
    isImageDeleteModeRef.current = false;
    activeToolRef.current = "text";
    setActiveTool("text");

    const textCanvas = textCanvasRef.current;
    if (!textCanvas) {
      return;
    }

    const active = textCanvas.getActiveObject();
    const t = active instanceof fabric.IText && active.isEditing ? active : null;
    if (!t) {
      return;
    }

    if (t.isEditing) {
      t.setSelectionStyles({ fontSize: next });
      // Базовый размер только для будущих символов, без set('fontSize') на весь блок.
      t.fontSize = next;
    } else {
      t.set("fontSize", next);
    }
    t.initDimensions();
    if (t.isEditing) {
      setTextEditingVisuals(t);
    }
    t.setCoords();
    textCanvas.fire("object:modified",{target:t});
    void persistFabricObject("text", t);
    textCanvas.requestRenderAll();
    recalcDocumentHeightRef.current?.();
    requestSaveRef.current?.();
  };

  const handleTextFontChange = (font:TextFontOption) => {
    textFontFamilyRef.current=font;setTextFontFamily(font);
    const c=textCanvasRef.current, active=c?.getActiveObject();
    if(!(active instanceof fabric.IText)||!active.isEditing)return;
    active.set({fontFamily:font});
    // Keep the original per-character sizes and colors while replacing the family.
    for(const row of Object.values(active.styles ?? {})) for(const style of Object.values(row)) delete style.fontFamily;
    active.initDimensions();active.setCoords();
    c?.fire("object:modified",{target:active});c?.requestRenderAll();
    recalcDocumentHeightRef.current?.();requestSaveRef.current?.();
  };
  const handlePaletteColor = (hex:string) => {
    if(activeToolRef.current==="text"){
      textColorRef.current=hex;setTextColor(hex);
      const c=textCanvasRef.current, active=c?.getActiveObject();
      if(active instanceof fabric.IText&&active.isEditing){
        active.set({fill:hex,cursorColor:hex});
        for(const row of Object.values(active.styles ?? {})) for(const style of Object.values(row)) delete style.fill;
        active.set("dirty",true);
        c?.fire("object:modified",{target:active});c?.requestRenderAll();
        requestSaveRef.current?.();
      }
    }else if(activeToolRef.current==="pencil"||isShapeTool(activeToolRef.current)){
      pencilColorRef.current=hex;setPencilColor(hex);
    }
  };

  const clearTextEditingVisuals = () => {
    const textCanvas = textCanvasRef.current;
    if (!textCanvas) {
      return;
    }

    const textObjects = textCanvas
      .getObjects()
      .filter((obj): obj is EditableTextObject => obj instanceof fabric.IText || obj instanceof fabric.Textbox);

    textObjects.forEach((text) => {
      if (text.isEditing) {
        text.exitEditing();
      }
      setTextIdleVisuals(text);
    });

    textCanvas.discardActiveObject();
    textCanvas.requestRenderAll();
  };

  useOfflineSync({
    enabled: Boolean(drawingIdToLoad),
    syncDrawingId: canvasObjectsDrawingId,
    canvasesReady,
    isRestoringRef: isLoadingDrawingRef,
    imgCanvasRef,
    textCanvasRef,
    drawCanvasRef,
  });

  const loadDrawing = useCallback(
    async (
      data: CanvasSnapshot,
      opts?: { isCancelled?: () => boolean; skipHistorySeed?: boolean },
    ) => {
      const isCancelled = opts?.isCancelled ?? (() => false);
      const imgCanvas = imgCanvasRef.current;
      const textCanvas = textCanvasRef.current;
      const drawCanvas = drawCanvasRef.current;
      if (!imgCanvas || !textCanvas || !drawCanvas) {
        return;
      }

      imgCanvas.clear();
      textCanvas.clear();
      drawCanvas.clear();
      imgCanvas.backgroundColor = "#ffffff";
      textCanvas.backgroundColor = "rgba(0,0,0,0)";
      drawCanvas.backgroundColor = "rgba(0,0,0,0)";

      const raw = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
      const source = (
        raw.content && typeof raw.content === "object"
          ? (raw.content as Record<string, unknown>)
          : raw
      ) as Record<string, unknown>;
      const snapshot = normalizeSnapshotByFabricType({
        imgLayer: source.imgLayer ?? source.img_layer ?? { objects: [] },
        textLayer: source.textLayer ?? source.text_layer ?? { objects: [] },
        drawLayer: source.drawLayer ?? source.draw_layer ?? { objects: [] },
        canvasWidth:
          typeof source.canvasWidth === "number"
            ? source.canvasWidth
            : typeof source.canvas_width === "number"
              ? source.canvas_width
              : undefined,
        canvasHeight:
          typeof source.canvasHeight === "number"
            ? source.canvasHeight
            : typeof source.canvas_height === "number"
              ? source.canvas_height
              : drawCanvas.getHeight(),
        savedAt:
          typeof source.savedAt === "string"
            ? source.savedAt
            : typeof source.saved_at === "string"
              ? source.saved_at
              : new Date().toISOString(),
      });
      const currentWidth = drawCanvas.getWidth();
      const restoredWidth =
        typeof snapshot.canvasWidth === "number" ? snapshot.canvasWidth : currentWidth;
      const restoredHeight =
        typeof snapshot.canvasHeight === "number"
          ? snapshot.canvasHeight
          : drawCanvas.getHeight();

      logicalBoardWidthRef.current = restoredWidth;
      imgCanvas.setDimensions({ width: restoredWidth, height: restoredHeight });
      textCanvas.setDimensions({ width: restoredWidth, height: restoredHeight });
      drawCanvas.setDimensions({ width: restoredWidth, height: restoredHeight });
      setCanvasHeight(restoredHeight);

      if (isCancelled()) {
        return;
      }

      const imgJson = patchImageLayerForLoad(snapshot.imgLayer ?? { objects: [] });
      await imgCanvas.loadFromJSON(imgJson);
      if (isCancelled()) {
        return;
      }
      await textCanvas.loadFromJSON((snapshot.textLayer ?? { objects: [] }) as never);
      if (isCancelled()) {
        return;
      }
      await drawCanvas.loadFromJSON((snapshot.drawLayer ?? { objects: [] }) as never);
      if (isCancelled()) {
        return;
      }

      imgCanvas.renderAll();
      textCanvas.renderAll();
      drawCanvas.renderAll();

      const images = imgCanvas
        .getObjects()
        .filter((obj): obj is fabric.FabricImage => obj instanceof fabric.FabricImage);
      const texts = textCanvas
        .getObjects()
        .filter((obj): obj is EditableTextObject => obj instanceof fabric.IText || obj instanceof fabric.Textbox);
      for (const t of texts) {
        bindITextSizeOnTextChangeRef.current?.(t);
      }
      const lastImage = images.length > 0 ? images[images.length - 1] : null;
      const lastText = texts.length > 0 ? texts[texts.length - 1] : null;

      lastInsertedImageRef.current = lastImage;
      lastTextObjectRef.current = lastText;
      recalcDocumentHeightRef.current?.();

      if (!opts?.skipHistorySeed) {
        try {
          undoStackRef.current = [JSON.parse(JSON.stringify(snapshot)) as CanvasSnapshot];
        } catch {
          undoStackRef.current = [];
        }
        redoStackRef.current = [];
      setCanRedo(false);
        setCanUndo(false);
      }
      suppressHistoryUntilRef.current = Date.now() + 400;
    },
    [],
  );

  const performUndo = useCallback(async () => {
    if (!canEdit || isLoadingDrawingRef.current || undoStackRef.current.length <= 1) {
      return;
    }
    const current = undoStackRef.current.pop();
    if (current) redoStackRef.current.push(current);
    setCanRedo(redoStackRef.current.length > 0);
    const prev = undoStackRef.current[undoStackRef.current.length - 1];
    if (!prev) {
      return;
    }
    isLoadingDrawingRef.current = true;
    try {
      await loadDrawing(JSON.parse(JSON.stringify(prev)) as CanvasSnapshot, {
        skipHistorySeed: true,
      });
    } finally {
      isLoadingDrawingRef.current = false;
    }
    setCanUndo(undoStackRef.current.length > 1);
    suppressHistoryUntilRef.current = Date.now() + 400;
    requestSaveRef.current?.();
  }, [loadDrawing,canEdit]);

  const performRedo = useCallback(async () => {
    if (!canEdit || isLoadingDrawingRef.current) return;
    const next = redoStackRef.current.pop();
    if (!next) return;
    setCanRedo(redoStackRef.current.length > 0);
    isLoadingDrawingRef.current = true;
    try {
      await loadDrawing(next, { skipHistorySeed: true });
      undoStackRef.current.push(next);
      setCanUndo(undoStackRef.current.length > 1);
    } finally {
      isLoadingDrawingRef.current = false;
    }
    requestSaveRef.current?.();
  }, [loadDrawing,canEdit]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || isLoadingDrawingRef.current) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName))) return;
      const key = event.key.toLowerCase();
      if (key === "y" || (key === "z" && event.shiftKey)) {
        event.preventDefault(); void performRedo();
      } else if (key === "z") {
        event.preventDefault(); void performUndo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [performRedo, performUndo]);

  const handleNewDocument = useCallback(async () => {
    if (!window.confirm(t("document.newConfirm"))) return;
    const img = imgCanvasRef.current, text = textCanvasRef.current, draw = drawCanvasRef.current;
    if (!img || !text || !draw) return;
    try {
      clearTextEditingVisuals();
      const snapshot = snapshotFromCanvases(img, text, draw);
      await persistSnapshotLocally(snapshot, { pendingSync: true });
      if (navigator.onLine) {
        if (drawingIdToLoad) await syncPendingLocalSnapshot();
        else await saveDraftSnapshot();
      }
      window.location.assign(`/?room=${newOwnedRoom()}`);
    } catch (e) {
      console.warn("Could not preserve current document", e);
      bumpNetworkError();
    }
  }, [snapshotFromCanvases, persistSnapshotLocally, drawingIdToLoad, syncPendingLocalSnapshot, saveDraftSnapshot, bumpNetworkError, t]);

  useEffect(() => {
    if (
      !imgCanvasElementRef.current ||
      !textCanvasElementRef.current ||
      !drawCanvasElementRef.current
    ) {
      return;
    }

    const imgCanvas = new fabric.Canvas(imgCanvasElementRef.current, {
      backgroundColor: "#ffffff",
      preserveObjectStacking: true,
      selection: false,
    });
    const textCanvas = new fabric.Canvas(textCanvasElementRef.current, {
      backgroundColor: "rgba(0,0,0,0)",
      preserveObjectStacking: true,
    });
    const drawCanvas = new fabric.Canvas(drawCanvasElementRef.current, {
      backgroundColor: "rgba(0,0,0,0)",
      preserveObjectStacking: true,
      isDrawingMode: true,
      selection: false,
    });

    imgCanvasRef.current = imgCanvas;
    textCanvasRef.current = textCanvas;
    drawCanvasRef.current = drawCanvas;

    const queueSaveDocument = () => {
      if (!isOwner || isLoadingDrawingRef.current) return;
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = setTimeout(async () => {
        // Always retain a local snapshot, even if a cloud request is in flight.
        const local = snapshotFromCanvases(imgCanvas, textCanvas, drawCanvas);
        try {
          await persistSnapshotLocally(local, { pendingSync: true });
          if (isSavingRef.current) {
            queueSaveDocument();
            return;
          }
          if (!navigator.onLine || !drawingIdToLoad) return;
          isSavingRef.current = true;
          beginNetworkOp();
          try {
            const content = await buildDocumentSnapshot(imgCanvas, textCanvas, drawCanvas);
            await updateDrawing({ id: drawingIdToLoad, content });
            await persistToDexie(content);
            await persistSnapshotLocally(content, { pendingSync: false });
            pendingImageStorageDeletesRef.current.clear();
          } finally {
            isSavingRef.current = false;
            endNetworkOp();
          }
        } catch (e) {
          console.warn("Autosave failed; local copy retained if available", e);
          bumpNetworkError();
        }
      }, SAVE_DEBOUNCE_MS);
    };
    requestSaveRef.current = queueSaveDocument;

    imgCanvas.wrapperEl.style.position = "absolute";
    imgCanvas.wrapperEl.style.inset = "0";
    imgCanvas.wrapperEl.style.left = "0";
    imgCanvas.wrapperEl.style.top = "0";
    imgCanvas.wrapperEl.style.width = "100%";
    imgCanvas.wrapperEl.style.height = "100%";
    imgCanvas.wrapperEl.style.zIndex = "1";
    textCanvas.wrapperEl.style.position = "absolute";
    textCanvas.wrapperEl.style.inset = "0";
    textCanvas.wrapperEl.style.left = "0";
    textCanvas.wrapperEl.style.top = "0";
    textCanvas.wrapperEl.style.width = "100%";
    textCanvas.wrapperEl.style.height = "100%";
    textCanvas.wrapperEl.style.zIndex = "2";
    drawCanvas.wrapperEl.style.position = "absolute";
    drawCanvas.wrapperEl.style.inset = "0";
    drawCanvas.wrapperEl.style.left = "0";
    drawCanvas.wrapperEl.style.top = "0";
    drawCanvas.wrapperEl.style.width = "100%";
    drawCanvas.wrapperEl.style.height = "100%";
    drawCanvas.wrapperEl.style.zIndex = "3";
    textCanvas.upperCanvasEl.style.pointerEvents = "auto";
    drawCanvas.upperCanvasEl.style.pointerEvents = "auto";

    const getLowestContentBottom = () => {
      let maxBottom = 0;
      [imgCanvas, textCanvas, drawCanvas].forEach((canvas) => {
        canvas.getObjects().forEach((obj) => {
          if (!obj.visible) {
            return;
          }
          const rect = obj.getBoundingRect();
          maxBottom = Math.max(maxBottom, rect.top + rect.height);
        });
      });
      return maxBottom;
    };

    const getRightmostContentEdge = () => {
      let edge = 0;
      [imgCanvas, textCanvas, drawCanvas].forEach(canvas => canvas.getObjects().forEach(obj => {
        if (!obj.visible) return;
        const rect = obj.getBoundingRect();
        if (obj instanceof fabric.Textbox) {
          // A textbox's empty space is not content; do not expand merely because its box fills the page.
          const ctx = textCanvas.contextContainer;
          ctx.save();
          ctx.font = `${obj.fontStyle ?? "normal"} ${obj.fontWeight ?? "normal"} ${obj.fontSize ?? 14}px ${obj.fontFamily ?? "Arial"}`;
          const measured = Math.max(0,...(obj.text ?? "").split("\n").map(line => ctx.measureText(line).width));
          ctx.restore();
          edge = Math.max(edge, rect.left + Math.min(rect.width, measured * (obj.scaleX ?? 1)));
        } else edge = Math.max(edge, rect.left + rect.width);
      }));
      return edge;
    };

    const clampTextObjectToDocumentBounds = (obj: fabric.Object | null | undefined) => {
      if (!(obj instanceof fabric.IText) && !(obj instanceof fabric.Textbox)) {
        return;
      }

      if (obj.originX !== "left" || obj.originY !== "top") {
        const p = obj.getPositionByOrigin("left","top");
        obj.set({originX:"left",originY:"top",left:p.x,top:p.y});
      }
      const docWidth = imgCanvas.getWidth();
      const docHeight = imgCanvas.getHeight();
      let left = typeof obj.left === "number" ? obj.left : TEXT_MIN_LEFT;
      let top = typeof obj.top === "number" ? obj.top : TEXT_MIN_TOP;
      left = Math.max(TEXT_MIN_LEFT, left);
      top = Math.max(TEXT_MIN_TOP, top);

      if (obj instanceof fabric.Textbox) {
        const maxWidth = Math.max(20, Math.floor(docWidth - left - TEXT_RIGHT_GUTTER));
        const currentWidth = typeof obj.width === "number" ? obj.width : maxWidth;
        if (currentWidth > maxWidth) {
          obj.set({ width: maxWidth });
          obj.initDimensions();
        }
      }

      const rightEdge = docWidth - TEXT_RIGHT_GUTTER;
      if (left + obj.getScaledWidth() > rightEdge) {
        if (obj instanceof fabric.Textbox) {
          const fitWidth = Math.max(20, Math.floor(rightEdge - left));
          const currentWidth = typeof obj.width === "number" ? obj.width : fitWidth;
          if (currentWidth > fitWidth) {
            obj.set({ width: fitWidth });
            obj.initDimensions();
          }
        }
        if (left + obj.getScaledWidth() > rightEdge) {
          left = Math.max(TEXT_MIN_LEFT, rightEdge - obj.getScaledWidth());
        }
      }

      const maxTop = Math.max(TEXT_MIN_TOP, docHeight - obj.getScaledHeight() - TEXT_MIN_TOP);
      if (top > maxTop) {
        top = maxTop;
      }

      obj.set({ left, top });
      obj.setCoords();
    };

    const recalcDocumentHeight = () => {
      const mobile = window.matchMedia("(max-width: 639px)").matches;
      const visibleWidth = mobile ? Math.max(1,window.innerWidth-24) : Math.min(653,Math.max(1,Math.floor(window.innerWidth*0.6133)));
      const previousWidth = logicalBoardWidthRef.current || (mobile ? MOBILE_VISIBLE_LOGICAL_WIDTH : Math.max(320,visibleWidth));
      const requiredRight = Math.ceil(getRightmostContentEdge()+DOCUMENT_RIGHT_PADDING);
      // Never crop existing wide imported documents; only bound new automatic expansion.
      const width = Math.max(previousWidth,Math.min(A4_LOGICAL_WIDTH,requiredRight));
      logicalBoardWidthRef.current = width;
      const displayWidth = mobile ? Math.ceil(width*visibleWidth/MOBILE_VISIBLE_LOGICAL_WIDTH) : visibleWidth;
      setCanvasDisplayWidth(prev=>prev===displayWidth?prev:displayWidth);
      const minHeight = getMinDocumentHeightForWidth(width);
      const contentBottom = getLowestContentBottom();
      const nextHeight = Math.max(
        minHeight,
        Math.ceil(contentBottom + DOCUMENT_BOTTOM_PADDING),
      );

      const displayHeight = Math.ceil(nextHeight * displayWidth / width);
      for (const canvas of [imgCanvas, textCanvas, drawCanvas]) {
        if (canvas.getWidth() !== width || canvas.getHeight() !== nextHeight) {
          canvas.setDimensions({ width, height: nextHeight }, { backstoreOnly: true });
        }
        canvas.setDimensions({ width: `${displayWidth}px`, height: `${displayHeight}px` }, { cssOnly: true });
        canvas.requestRenderAll();
      }
      setCanvasHeight((prev) => (prev === displayHeight ? prev : displayHeight));
    };

    const scheduleRecalc = () => {
      window.requestAnimationFrame(() => recalcDocumentHeight());
    };

    recalcDocumentHeight();
    recalcDocumentHeightRef.current = () => recalcDocumentHeight();
    window.addEventListener("resize", scheduleRecalc);

    const undoSnapshotFingerprint = (s: CanvasSnapshot) =>
      JSON.stringify({
        imgLayer: s.imgLayer,
        textLayer: s.textLayer,
        drawLayer: s.drawLayer,
        canvasWidth: s.canvasWidth,
        canvasHeight: s.canvasHeight,
      });

    const commitUndoHistory = async () => {
      if (isLoadingDrawingRef.current) {
        return;
      }
      if (Date.now() < suppressHistoryUntilRef.current) {
        return;
      }
      const ic = imgCanvasRef.current;
      const tc = textCanvasRef.current;
      const dc = drawCanvasRef.current;
      if (!ic || !tc || !dc) {
        return;
      }
      const snap = snapshotFromCanvases(ic, tc, dc);
      const fp = undoSnapshotFingerprint(snap);
      const top = undoStackRef.current[undoStackRef.current.length - 1];
      if (top && undoSnapshotFingerprint(top) === fp) {
        return;
      }
      redoStackRef.current = [];
      setCanRedo(false);
      undoStackRef.current.push(JSON.parse(JSON.stringify(snap)) as CanvasSnapshot);
      while (undoStackRef.current.length > 25) {
        undoStackRef.current.shift();
      }
      setCanUndo(undoStackRef.current.length > 1);
    };

    let historyDebounce: ReturnType<typeof setTimeout> | null = null;
    const scheduleUndoHistory = () => {
      if (historyDebounce) {
        clearTimeout(historyDebounce);
      }
      historyDebounce = setTimeout(() => {
        historyDebounce = null;
        void commitUndoHistory();
      }, 480);
    };

    drawCanvas.on("path:created", (event) => {
      if (!event.path) {
        return;
      }
      ensureObjectUuid(event.path);
      markObjectUpdatedAt(event.path);
      if (activeToolRef.current !== "eraser") {
        event.path.set({ stroke: pencilColorRef.current });
        event.path.globalCompositeOperation = "source-over";
      } else {
        event.path.globalCompositeOperation = "destination-out";
      }
      void persistFabricObject("draw", event.path);
      drawCanvas.renderAll();
      scheduleRecalc();
      queueSaveDocument();
    });

    let shapeStart: { x: number; y: number; tool: ShapeTool } | null = null;
    const clearShapePreview = () => {shapeStart=null;shapePreviewPathRef.current?.setAttribute("d","");};
    const renderShapePreview = (pos:{x:number;y:number}) => {
      if(!shapeStart)return;
      const svg=shapePreviewSvgRef.current,path=shapePreviewPathRef.current;
      if(!svg||!path)return;
      svg.setAttribute("viewBox",`0 0 ${drawCanvas.getWidth()} ${drawCanvas.getHeight()}`);
      path.setAttribute("d",shapePath(shapeStart.tool,shapeStart,pos)??"");
      path.setAttribute("stroke",pencilColorRef.current);
      path.setAttribute("stroke-width",String(pencilWidthRef.current));
    };
    window.addEventListener("blur",clearShapePreview);
    drawCanvas.upperCanvasEl.addEventListener("pointercancel",clearShapePreview);
    drawCanvas.on("mouse:down", (event) => {
      const tool = activeToolRef.current;
      if (!canEdit || !isShapeTool(tool) || isImageDeleteModeRef.current || isLoadingDrawingRef.current) return;
      const pos = drawCanvas.getScenePoint(event.e);
      shapeStart = { x: pos.x, y: pos.y, tool };
    });
    drawCanvas.on("mouse:move",event=>{
      if(!shapeStart)return;
      if(shapeStart.tool!==activeToolRef.current||isLoadingDrawingRef.current){clearShapePreview();return;}
      renderShapePreview(drawCanvas.getScenePoint(event.e));
    });
    drawCanvas.on("mouse:up", (event) => {
      const start = shapeStart;
      clearShapePreview();
      if (!start || start.tool !== activeToolRef.current || isLoadingDrawingRef.current) return;
      const pos = drawCanvas.getScenePoint(event.e);
      const d = shapePath(start.tool, start, pos);
      if (!d) return;
      const path = new fabric.Path(d, { stroke: pencilColorRef.current, strokeWidth: pencilWidthRef.current,
        fill: "transparent", strokeLineCap: "round", strokeLineJoin: "round",
        selectable: false, evented: false, objectCaching: false });
      path.set({[SHAPE_MODEL_KEY]:JSON.stringify(makeShapeModel(start.tool,start,pos))} as object);
      drawCanvas.add(path);
      drawCanvas.fire("path:created", { path });
    });

    const handleTextPointer = (event: fabric.TPointerEventInfo) => {
      if (!canEdit || isImageDeleteModeRef.current) {
        return;
      }
      if (activeToolRef.current === "text") {
        const p = textCanvas.getScenePoint(event.e);
        lastTextClickPointRef.current = { x: p.x, y: p.y };
        const hit = textCanvas.findTarget(event.e);
        if (hit instanceof fabric.IText || hit instanceof fabric.Textbox) {
          lastTextClickTargetRef.current = hit;
        } else {
          lastTextClickTargetRef.current = null;
        }
      }
      if (activeToolRef.current !== "text") {
        if (!event.target) {
          clearTextEditingVisuals();
          queueSaveDocument();
        }
        return;
      }
      if (event.target instanceof fabric.IText || event.target instanceof fabric.Textbox) {
        lastTextObjectRef.current = event.target;
        setTextEditingVisuals(event.target);
        textCanvas.setActiveObject(event.target);
        event.target.enterEditing();
        event.target.hiddenTextarea?.focus({preventScroll:true});
        applyTextLocaleToObject(event.target);
        bindTextKeyboardShortcuts(event.target);
        textCanvas.requestRenderAll();
        queueSaveDocument();
        return;
      }
      clearTextEditingVisuals();
      const p = textCanvas.getScenePoint(event.e);
      const frame = getVisibleTextFrame(textCanvas,p.x,p.y);
      const size = textFontSizeRef.current;
      const newText = new fabric.Textbox("", {
        ...frame,
        originX:"left", originY:"top",
        fontFamily: textFontFamilyRef.current,
        fontSize: size,
        fill: textColorRef.current,
        editable: true,
        objectCaching: false,
        splitByGrapheme: false,
        direction: textInputLocaleRef.current.rtl ? "rtl" : "ltr",
        textAlign: textInputLocaleRef.current.rtl ? "right" : "left",
        backgroundColor: "rgba(255,255,255,0.25)",
        padding: TEXT_HORIZONTAL_PADDING,
        borderColor: "rgba(255, 80, 80, 0.35)",
        editingBorderColor: "rgba(255, 80, 80, 0.55)",
        cursorColor: "#000000",
        selectionColor: "rgba(255, 80, 80, 0.15)",
      });
      textWrapWidthsRef.current.set(newText,frame.width);
      newText.initDimensions();
      setTextIdleVisuals(newText);
      bindITextSizeOnTextChange(newText);
      newText.on("editing:entered", () => {
        setTextEditingVisuals(newText);
        applyTextLocaleToObject(newText);
        bindTextKeyboardShortcuts(newText);
        textCanvas.requestRenderAll();
        recalcDocumentHeightRef.current?.();
      });
      newText.on("editing:exited", () => {
        setTextIdleVisuals(newText);
        textCanvas.requestRenderAll();
        recalcDocumentHeightRef.current?.();
        requestSaveRef.current?.();
      });
      lastTextObjectRef.current = newText;
      textCanvas.add(newText);
      textCanvas.setActiveObject(newText);
      newText.enterEditing();
      newText.hiddenTextarea?.focus({preventScroll:true});
      applyTextLocaleToObject(newText);
      bindTextKeyboardShortcuts(newText);
      textCanvas.requestRenderAll();
      recalcDocumentHeightRef.current?.();
      queueSaveDocument();
    };

    drawCanvas.on("mouse:down", handleTextPointer);
    textCanvas.on("mouse:down", handleTextPointer);
    const onTextTransform = (event: { target?: fabric.Object | null }) => {
      clampTextObjectToDocumentBounds((event.target as fabric.Object | null) ?? null);
      textCanvas.requestRenderAll();
    };
    textCanvas.on("object:moving", onTextTransform);
    textCanvas.on("object:modified", onTextTransform);
    textCanvas.on("text:changed", (event) => {
      const obj = event.target;
      if (!(obj instanceof fabric.Textbox) || !obj.isEditing || isLoadingDrawingRef.current) return;
      const width = textWrapWidthsRef.current.get(obj) ?? Math.max(20,obj.width ?? 20);
      const ctx = textCanvas.contextContainer;
      ctx.save();
      ctx.font = `${obj.fontStyle ?? "normal"} ${obj.fontWeight ?? "normal"} ${obj.fontSize ?? 14}px ${obj.fontFamily ?? "Arial"}`;
      const tooLong = (obj.text ?? "").split(/\s+/).some(word=>ctx.measureText(word).width>width);
      ctx.restore();
      if (obj.width !== width || obj.splitByGrapheme !== tooLong) {
        obj.set({width,splitByGrapheme:tooLong});
        obj.initDimensions();
        obj.setCoords();
      }
      scheduleRecalc();
      queueSaveDocument();
    });

    textCanvas.on("mouse:dblclick", (event) => {
      if (!(event.target instanceof fabric.IText) && !(event.target instanceof fabric.Textbox)) {
        return;
      }
      lastTextObjectRef.current = event.target;
      setTextEditingVisuals(event.target);
      textCanvas.setActiveObject(event.target);
      event.target.enterEditing();
      event.target.selectAll();
      event.target.hiddenTextarea?.focus({preventScroll:true});
      applyTextLocaleToObject(event.target);
      bindTextKeyboardShortcuts(event.target);
      textCanvas.requestRenderAll();
      queueSaveDocument();
    });

    imgCanvas.on("mouse:down", (event) => {
      if (!isImageDeleteModeRef.current) {
        return;
      }
      const target = event.target ?? imgCanvas.getActiveObject();
      if (!(target instanceof fabric.FabricImage)) {
        return;
      }
      if (lastInsertedImageRef.current === target) {
        lastInsertedImageRef.current = null;
      }
      imgCanvas.remove(target);
      imgCanvas.discardActiveObject();
      imgCanvas.renderAll();
      scheduleRecalc();
      queueSaveDocument();
    });

    imgCanvas.on("object:removed", (e) => {
      if (isLoadingDrawingRef.current) {
        return;
      }
      const t = e.target;
      if (t && t instanceof fabric.FabricImage) {
        const p = t.get(STORAGE_PATH_KEY) as string | undefined;
        if (typeof p === "string" && p.length > 0) {
          pendingImageStorageDeletesRef.current.add(p);
        }
      }
    });

    [imgCanvas, textCanvas, drawCanvas].forEach((canvas) => {
      canvas.on("object:added", (evt) => {
        const target = evt.target as fabric.Object | null;
        ensureObjectUuid(target);
        if (!isLoadingDrawingRef.current) markObjectUpdatedAt(target);
        if (
          canvas === textCanvas &&
          (target instanceof fabric.IText || target instanceof fabric.Textbox)
        ) {
          ensureTextUiBound(target);
        }
      });
      canvas.on("object:modified", (evt) => markObjectUpdatedAt(evt.target as fabric.Object | null));
      canvas.on("object:added", (evt) => {
        const layer: "img" | "text" | "draw" =
          canvas === imgCanvas ? "img" : canvas === textCanvas ? "text" : "draw";
        void persistFabricObject(layer, evt.target as fabric.Object | null);
      });
      canvas.on("object:modified", (evt) => {
        const layer: "img" | "text" | "draw" =
          canvas === imgCanvas ? "img" : canvas === textCanvas ? "text" : "draw";
        void persistFabricObject(layer, evt.target as fabric.Object | null);
      });
      canvas.on("object:added", scheduleRecalc);
      canvas.on("object:removed", scheduleRecalc);
      canvas.on("object:modified", scheduleRecalc);
      canvas.on("object:added", queueSaveDocument);
      canvas.on("object:removed", queueSaveDocument);
      canvas.on("object:modified", queueSaveDocument);
      canvas.on("object:added", () => {
        void commitUndoHistory();
      });
      canvas.on("object:removed", () => {
        void commitUndoHistory();
      });
      canvas.on("object:modified", () => {
        scheduleUndoHistory();
      });
    });

    undoStackRef.current = [snapshotFromCanvases(imgCanvas, textCanvas, drawCanvas)];
    redoStackRef.current = [];
      setCanRedo(false);
    setCanUndo(false);
    setCanvasesReady(true);

    return () => {
      setCanvasesReady(false);
      if (historyDebounce) {
        clearTimeout(historyDebounce);
        historyDebounce = null;
      }
      window.removeEventListener("resize", scheduleRecalc);
      window.removeEventListener("blur",clearShapePreview);
      drawCanvas.upperCanvasEl.removeEventListener("pointercancel",clearShapePreview);
      recalcDocumentHeightRef.current = null;
      requestSaveRef.current = null;
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      textCanvas.off("object:moving", onTextTransform);
      textCanvas.off("object:modified", onTextTransform);
      imgCanvas.dispose();
      textCanvas.dispose();
      drawCanvas.dispose();
      imgCanvasRef.current = null;
      textCanvasRef.current = null;
      drawCanvasRef.current = null;
    };
  }, [beginNetworkOp, buildDocumentSnapshot, drawingIdToLoad, endNetworkOp, persistFabricObject, snapshotFromCanvases, persistSnapshotLocally, persistToDexie, bumpNetworkError,isOwner,canEdit]);

  useEffect(() => {
    const onOnline = () => {
      void syncPendingLocalSnapshot();
      void syncOfflineChanges();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [syncOfflineChanges, syncPendingLocalSnapshot]);

  useEffect(() => {
    if (!canvasesReady) {
      return;
    }
    const timer = window.setInterval(async () => {
      if (typeof navigator !== "undefined" && navigator.onLine) {
        return;
      }
      const imgCanvas = imgCanvasRef.current;
      const textCanvas = textCanvasRef.current;
      const drawCanvas = drawCanvasRef.current;
      if (!imgCanvas || !textCanvas || !drawCanvas) {
        return;
      }
      try {
        const snapshot = snapshotFromCanvases(imgCanvas, textCanvas, drawCanvas);
        await persistSnapshotLocally(snapshot, { pendingSync: true });
        await persistToDexie(snapshot);
      } catch (e) {
        console.warn("Offline autosave to IndexedDB failed:", e);
      }
    }, OFFLINE_AUTOSAVE_MS);
    return () => window.clearInterval(timer);
  }, [snapshotFromCanvases, canvasesReady, persistSnapshotLocally, persistToDexie]);

  useEffect(() => {
    if (!canvasesReady || !isOwner) return;
    let cancelled = false;
    const run = async () => {
      isLoadingDrawingRef.current = true;
      try {
        const local = await getLocalCanvasSnapshot(localSnapshotId);
        if (cancelled) return;
        if (local && (local.pendingSync || !navigator.onLine || !drawingIdToLoad)) {
          await loadDrawing(local.snapshot, { isCancelled: () => cancelled });
          const info = await db.projects.get(localSnapshotId);
          if (!cancelled && info?.name) setDefaultWorkName(info.name);
          return;
        }
        if (drawingIdToLoad && navigator.onLine) {
          const drawing = await getDrawingById(drawingIdToLoad);
          if (cancelled) return;
          const base = drawing.content;
          if (!base) return;
          let rows = await getLocalCanvasObjectsByDrawingId(drawingIdToLoad);
          try {
            await replaceDrawingCanvasObjectsLocal(drawingIdToLoad, await fetchCanvasObjectsFromSupabase(drawingIdToLoad));
            rows = await getLocalCanvasObjectsByDrawingId(drawingIdToLoad);
          } catch (e) { console.warn("Object hydration failed; using stored snapshot", e); }
          if (cancelled) return;
          const snapshot = rows.length ? buildSnapshotFromObjectRows(rows, base) : normalizeSnapshotByFabricType(base);
          await loadDrawing(snapshot, { isCancelled: () => cancelled });
          if (!cancelled) {
            setDefaultWorkName(drawing.name);
            await persistSnapshotLocally(snapshot, { pendingSync: rows.some(row => row.sync_status === "pending") });
          }
        } else if (!drawingIdToLoad && navigator.onLine && draftRoomIdRef.current) {
          const latest = await getLatestDrawingByRoom(draftRoomIdRef.current);
          if (cancelled || !latest) return;
          if (window.confirm(t("document.recoverConfirm"))) {
            await loadDrawing(latest.content, { isCancelled: () => cancelled });
            draftRowIdRef.current = latest.id;
            await persistSnapshotLocally(latest.content, { pendingSync: false });
          }
        }
      } catch (e) {
        if (!cancelled) {
          const local = await getLocalCanvasSnapshot(localSnapshotId).catch(() => null);
          if (local && !cancelled) await loadDrawing(local.snapshot, { isCancelled: () => cancelled });
          console.warn("Restore failed", e);
          bumpNetworkError();
        }
      } finally {
        if (!cancelled) isLoadingDrawingRef.current = false;
      }
    };
    void run();
    return () => { cancelled = true; };
  }, [canvasesReady, drawingIdToLoad, localSnapshotId, loadDrawing, persistSnapshotLocally, bumpNetworkError,isOwner]);

  useEffect(() => {
    if (!canvasesReady) {
      return;
    }
    const timer = window.setInterval(() => {
      if (isLoadingDrawingRef.current) {
        return;
      }
      void saveDraftSnapshot();
    }, AUTOSAVE_DRAFT_MS);
    return () => window.clearInterval(timer);
  }, [canvasesReady, saveDraftSnapshot]);

  useEffect(() => {
    const onPageHide = () => {
      if (didManualSaveRef.current) {
        return;
      }
      const img = imgCanvasRef.current, text = textCanvasRef.current, draw = drawCanvasRef.current;
      if (!isLoadingDrawingRef.current && img && text && draw) {
        void persistSnapshotLocally(snapshotFromCanvases(img, text, draw), { pendingSync: true }).catch(console.warn);
      }
      void saveDraftSnapshot({ forcePreview: true });
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, [saveDraftSnapshot, persistSnapshotLocally, snapshotFromCanvases]);

  useEffect(() => {
    isImageDeleteModeRef.current = isImageDeleteMode;
    const textCanvas = textCanvasRef.current;
    const drawCanvas = drawCanvasRef.current;
    if (!drawCanvas || !textCanvas) {
      return;
    }

    const isTextMode = activeTool === "text";
    const isPanMode = activeTool === "pan";
    const textPointerEvents = !canEdit || isImageDeleteMode || isPanMode ? "none" : "auto";
    const drawPointerEvents = !canEdit || isImageDeleteMode || isTextMode || isPanMode ? "none" : "auto";

    textCanvas.wrapperEl.style.pointerEvents = textPointerEvents;
    drawCanvas.wrapperEl.style.pointerEvents = drawPointerEvents;
    textCanvas.upperCanvasEl.style.pointerEvents = textPointerEvents;
    drawCanvas.upperCanvasEl.style.pointerEvents = drawPointerEvents;
  }, [activeTool, isImageDeleteMode,canEdit,canvasesReady]);

  useEffect(() => {
    activeToolRef.current = activeTool;
    pencilColorRef.current = pencilColor;
    pencilWidthRef.current = pencilWidth;
    const drawCanvas = drawCanvasRef.current;
    const textCanvas = textCanvasRef.current;
    if (!drawCanvas || !textCanvas) {
      return;
    }

    if (activeTool === "eraser") {
      const EraserBrush = (fabric as FabricWithEraser).EraserBrush;
      if (EraserBrush) {
        drawCanvas.freeDrawingBrush = new EraserBrush(drawCanvas);
      } else {
        const brush = new fabric.PencilBrush(drawCanvas);
        brush.width = 24;
        brush.color = "#000000";
        drawCanvas.freeDrawingBrush = brush;
      }
    } else {
      const brush = new fabric.PencilBrush(drawCanvas);
      brush.width = pencilWidth;
      brush.color = pencilColor;
      drawCanvas.freeDrawingBrush = brush;
    }
    drawCanvas.skipTargetFind = isShapeTool(activeTool) || activeTool === "pan";
    drawCanvas.defaultCursor = isShapeTool(activeTool) ? "crosshair" : "default";
    drawCanvas.isDrawingMode =
      canEdit && !isImageDeleteMode && (activeTool === "pencil" || activeTool === "eraser");
    textCanvas.defaultCursor = activeTool === "text" ? "text" : "default";
  }, [activeTool, isImageDeleteMode, pencilColor, pencilWidth,canEdit,canvasesReady]);

  useEffect(() => {
    textFontSizeRef.current = textFontSize;
  }, [textFontSize]);

  const addText = () => {
    if(!canEdit)return;
    setIsImageDeleteMode(false);
    isImageDeleteModeRef.current = false;
    activeToolRef.current = "text";
    setActiveTool("text");
    const textCanvas = textCanvasRef.current;
    const drawCanvas = drawCanvasRef.current;
    if (!textCanvas || !drawCanvas) {
      return;
    }


    textCanvas.wrapperEl.style.pointerEvents = "auto";
    textCanvas.upperCanvasEl.style.pointerEvents = "auto";
    drawCanvas.wrapperEl.style.pointerEvents = "none";
    drawCanvas.upperCanvasEl.style.pointerEvents = "none";
    drawCanvas.isDrawingMode = false;
    textCanvas.defaultCursor = "text";

    const canvasWidth = textCanvas.getWidth();
    const baseLeft = Math.max(TEXT_MIN_LEFT, canvasWidth * 0.1);
    const baseTop = 48;
    let nextLeft = baseLeft;
    let nextTop = baseTop;

    const clickPoint = lastTextClickPointRef.current;
    if (clickPoint) {
      nextLeft = Math.max(TEXT_MIN_LEFT, clickPoint.x);
      nextTop = Math.max(TEXT_MIN_TOP, clickPoint.y);
    }

    const targetAtClick =
      lastTextClickTargetRef.current &&
      textCanvas.getObjects().includes(lastTextClickTargetRef.current)
        ? lastTextClickTargetRef.current
        : null;
    if (targetAtClick) {
      const targetLeft = targetAtClick.left ?? nextLeft;
      const targetTop = targetAtClick.top ?? nextTop;
      const targetWidth = targetAtClick.getScaledWidth();
      const shiftedRight = targetLeft + targetWidth + 20;
      if (shiftedRight + 120 <= canvasWidth - TEXT_RIGHT_GUTTER) {
        nextLeft = shiftedRight;
        nextTop = targetTop;
      } else {
        nextLeft = TEXT_MIN_LEFT;
        nextTop = targetTop + targetAtClick.getScaledHeight() + 20;
      }
    }

    const canvasHeight = textCanvas.getHeight();
    nextLeft = Math.max(TEXT_MIN_LEFT, nextLeft);
    const maxTop = Math.max(TEXT_MIN_TOP, canvasHeight - 40);
    nextTop = Math.min(Math.max(TEXT_MIN_TOP, nextTop), maxTop);

    // Клик рядом с правым краем: сначала пробуем сдвиг влево, иначе перенос вниз к левому краю.
    const minTextboxWidth = 120;
    const rightBound = canvasWidth - TEXT_RIGHT_GUTTER;
    if (nextLeft + minTextboxWidth > rightBound) {
      const shiftedLeft = Math.max(TEXT_MIN_LEFT, rightBound - minTextboxWidth);
      if (shiftedLeft + minTextboxWidth <= rightBound) {
        nextLeft = shiftedLeft;
      } else {
        nextLeft = TEXT_MIN_LEFT;
        nextTop = Math.min(maxTop, nextTop + 20);
      }
    }

    const newText = new fabric.Textbox("", {
      ...getVisibleTextFrame(textCanvas,nextLeft,nextTop),
      originX:"left", originY:"top",
      fontFamily: textFontFamilyRef.current,
      fontSize: textFontSizeRef.current,
      fill: textColorRef.current,
      editable: true,
      objectCaching: false,
      splitByGrapheme: false,
        direction: textInputLocaleRef.current.rtl ? "rtl" : "ltr",
        textAlign: textInputLocaleRef.current.rtl ? "right" : "left",
    });

    // Чтобы остальные участники могли открыть редактирование сразу после INSERT.
    (newText as fabric.Object & { set: (k: string, v: boolean) => void }).set(FORCE_EDIT_KEY, true);

    if (!clickPoint && textCanvas.getObjects().length) {
      const smartPos = getSmartPosition(textCanvas,newText);
      newText.set(getVisibleTextFrame(textCanvas,smartPos.left,smartPos.top));
    }
    textWrapWidthsRef.current.set(newText,Math.max(20,newText.width ?? 20));
    newText.initDimensions();
    newText.setCoords();

    ensureTextUiBound(newText);
    lastTextObjectRef.current = newText;
    textCanvas.add(newText);
    // Сразу после add — чтобы гарантированно появился курсор/обновление.
    textCanvas.requestRenderAll();
    textCanvas.setActiveObject(newText);
    newText.enterEditing();
    try {
      const len = typeof newText.text === "string" ? newText.text.length : 0;
      newText.hiddenTextarea?.setSelectionRange(len, len);
    } catch {
      // ignore
    }
    newText.hiddenTextarea?.focus({preventScroll:true});
  };

  const openFileDialog = () => {
    fileInputRef.current?.click();
  };

  const saveToSupabase = async (name: string, copy = false) => {
    if(!isOwner)return;
    const imgCanvas = imgCanvasRef.current;
    const textCanvas = textCanvasRef.current;
    const drawCanvas = drawCanvasRef.current;
    if (!imgCanvas || !textCanvas || !drawCanvas) {
      return;
    }

    const trimmed = name.trim() || "MyBoard";
    setIsSavingToDrawings(true);
    beginNetworkOp();
    didManualSaveRef.current = true;
    try {
      const content = await buildDocumentSnapshot(imgCanvas, textCanvas, drawCanvas);
      if (!navigator.onLine) throw new Error("Saved locally; cloud save needs a connection");
      const previewBlob = await renderPreviewBlob(imgCanvas, textCanvas, drawCanvas);
      const previewDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(previewBlob);
      });
      const roomIdForSave = copy ? newOwnedRoom() :
        (typeof collabRoomId === "string" && collabRoomId.trim()) ||
        `saved:${crypto.randomUUID()}`;
      if (!copy) await upsertProjectLocal({
        id: drawingIdToLoad ?? localSnapshotId,
        name: trimmed,
        updated_at: content.savedAt,
      });
      const copyContent = copy ? freshBoardIdentity(content, () => crypto.randomUUID()) : content;
      const input = { name: trimmed, content: copyContent, roomId: roomIdForSave, previewUrl: previewDataUrl };
      const created = drawingIdToLoad && !copy ? await updateDrawing({ id: drawingIdToLoad, ...input }) : await createDrawing(input);
      await putLocalCanvasSnapshot(created.id, copyContent, false);
      if (copy) {
        await upsertProjectLocal({ id: created.id, name: trimmed, updated_at: copyContent.savedAt });
        publishSavedWorkCreated(created);
        requestSavedWorksRefresh();
        setSaveSuccessTick((n) => n + 1);
        return; // Keep the current work and collaboration room untouched.
      }
      router.replace(`/?id=${encodeURIComponent(created.id)}&room=${encodeURIComponent(collabRoomId)}`);
      publishSavedWorkCreated(created);
      requestSavedWorksRefresh();
      setSaveSuccessTick((n) => n + 1);
      if (draftRowIdRef.current) {
        try {
          await deleteDrawingById(draftRowIdRef.current);
        } catch (e) {
          console.warn("Failed to remove draft after manual save:", e);
        }
      }
      localStorage.removeItem(DRAFT_ROW_ID_KEY);
      localStorage.removeItem(DRAFT_EXPIRES_AT_KEY);
      setDefaultWorkName(trimmed);
      pendingImageStorageDeletesRef.current.clear();
    } catch (error) {
      console.warn("saveToSupabase failed:", error);
      bumpNetworkError();
    } finally {
      didManualSaveRef.current = false;
      endNetworkOp();
      setIsSavingToDrawings(false);
    }
  };

  const renderBoardToExportCanvas = (): HTMLCanvasElement | null => {
    const imgCanvas = imgCanvasRef.current;
    const textCanvas = textCanvasRef.current;
    const drawCanvas = drawCanvasRef.current;
    if (!imgCanvas || !textCanvas || !drawCanvas) {
      return null;
    }

    const width = drawCanvas.getWidth();
    const height = drawCanvas.getHeight();
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = width;
    exportCanvas.height = height;

    const context = exportCanvas.getContext("2d");
    if (!context) {
      return null;
    }

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(imgCanvas.lowerCanvasEl, 0, 0, width, height);
    context.drawImage(textCanvas.lowerCanvasEl, 0, 0, width, height);
    context.drawImage(drawCanvas.lowerCanvasEl, 0, 0, width, height);
    return exportCanvas;
  };

  const exportBoardDocument = useCallback(
    async (format: BoardExportFormat) => {
      const exportCanvas = renderBoardToExportCanvas();
      if (!exportCanvas) {
        return;
      }

      const ts = Date.now();
      if (format === "png") {
        const link = document.createElement("a");
        link.href = exportCanvas.toDataURL("image/png");
        link.download = `myboard-${ts}.png`;
        link.click();
        return;
      }

      if (format === "jpeg") {
        try {
          await new Promise<void>((resolve, reject) => {
            exportCanvas.toBlob(
              (blob) => {
                if (!blob) {
                  reject(new Error("jpeg blob"));
                  return;
                }
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `myboard-${ts}.jpg`;
                a.click();
                URL.revokeObjectURL(url);
                resolve();
              },
              "image/jpeg",
              0.92,
            );
          });
        } catch {
          bumpNetworkError();
        }
        return;
      }

      if (format === "pdf-a4" || format === "pdf-a3") {
        try {
          const { jsPDF } = await import("jspdf");
          const paper = format === "pdf-a4" ? "a4" : "a3";
          const plan = planPdfPages(exportCanvas.width, exportCanvas.height, paper);
          const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: paper });
          const slice = document.createElement("canvas");
          slice.width = exportCanvas.width;
          for (const [i, page] of plan.pages.entries()) {
            if (i) doc.addPage(paper, "portrait");
            slice.height = page.pixelHeight;
            const ctx = slice.getContext("2d");
            if (!ctx) throw new Error("PDF canvas unavailable");
            ctx.drawImage(exportCanvas, 0, page.top, slice.width, page.pixelHeight, 0, 0, slice.width, page.pixelHeight);
            doc.addImage(slice.toDataURL("image/png"), "PNG", plan.margin, plan.margin, plan.usableWidth, page.mmHeight);
          }
          doc.save(`myboard-${ts}-${paper}.pdf`);
        } catch (e) { console.warn("Paginated PDF export failed", e); bumpNetworkError(); }
        return;
      }
      if (format === "pdf") {
        try {
          const { jsPDF } = await import("jspdf");
          const w = exportCanvas.width;
          const h = exportCanvas.height;
          const doc = new jsPDF(w > h ? "l" : "p", "px", [w, h]);
          const imgData = exportCanvas.toDataURL("image/jpeg", 0.92);
          doc.addImage(imgData, "JPEG", 0, 0, w, h);
          doc.save(`myboard-${ts}.pdf`);
        } catch (e) {
          console.warn("export pdf:", e);
          bumpNetworkError();
        }
      }
    },
    [bumpNetworkError],
  );

  const exportPortableProject = async () => {
    const img = imgCanvasRef.current, text = textCanvasRef.current, draw = drawCanvasRef.current;
    if (!img || !text || !draw || isLoadingDrawingRef.current) return;
    try {
      clearTextEditingVisuals();
      const snapshot = snapshotFromCanvases(img, text, draw);
      const objects = projectObjects(snapshot.imgLayer);
      const images = img.getObjects();
      for (const [i, obj] of objects.entries()) {
        const image = images[i];
        if (!(image instanceof fabric.FabricImage)) throw new Error("Unsupported image");
        // Use original loaded pixels, rather than a remote link or the composited board.
        const element = image.getElement();
        const w = element instanceof HTMLImageElement ? element.naturalWidth : element.width;
        const h = element instanceof HTMLImageElement ? element.naturalHeight : element.height;
        if (!w || !h || w * h > 16000000) throw new Error("Image too large for portable backup");
        const tmp = document.createElement("canvas");
        tmp.width = w; tmp.height = h;
        const ctx = tmp.getContext("2d");
        if (!ctx) throw new Error("Image export not available");
        ctx.drawImage(element as CanvasImageSource, 0, 0);
        obj.src = tmp.toDataURL("image/png");
        delete obj.mbStoragePath; delete obj.crossOrigin;
        tmp.width = 1; tmp.height = 1;
      }
      const data = makePortableBoard(defaultWorkName, snapshot);
      const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url; a.download = `myboard-${Date.now()}.myboard`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) {
      console.warn("Portable export failed", e);
      window.alert(t("project.exportError"));
    }
  };

  const openImportedDraft = async (name: string, snapshot: CanvasSnapshot) => {
    if(!isOwner)return;
    // The Fabric elements exist before asynchronous local/cloud restoration finishes.
    // Do not silently discard a selected file during that interval or overwrite a restoring board.
    const deadline = Date.now() + 15000;
    while (isLoadingDrawingRef.current || !imgCanvasRef.current || !textCanvasRef.current || !drawCanvasRef.current) {
      if (Date.now() >= deadline) throw new Error("Current document is not ready for import");
      await new Promise<void>(resolve => window.setTimeout(resolve, 50));
    }
    const img = imgCanvasRef.current, text = textCanvasRef.current, draw = drawCanvasRef.current;
    if (!img || !text || !draw) throw new Error("Current document is unavailable");
    if (!window.confirm(t("project.importConfirm"))) return;
    clearTextEditingVisuals();
    await persistSnapshotLocally(snapshotFromCanvases(img, text, draw), { pendingSync: true });
    const room = newOwnedRoom(), id = `draft:${room}`;
    const fresh = freshBoardIdentity(snapshot, () => crypto.randomUUID());
    await putLocalCanvasSnapshot(id, fresh, true);
    await upsertProjectLocal({ id, name, updated_at: fresh.savedAt });
    window.location.assign(`/?room=${room}`);
  };

  const importPortableProject = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > MAX_PROJECT_BYTES) throw new Error("Project exceeds 30 MB");
      const { name, snapshot } = validatePortableBoard(JSON.parse(await file.text()));
      await openImportedDraft(name, snapshot);
    } catch (e) {
      console.warn("Portable import failed", e);
      window.alert(t("project.importError"));
    }
  };

  const onPdfSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    beginNetworkOp();
    try {
      await openImportedDraft(file.name.replace(/\.pdf$/i, ""), await importPdfSnapshot(file));
    } catch (e) {
      console.warn("PDF import failed", e);
      window.alert(t("project.pdfError"));
    } finally { endNetworkOp(); }
  };

  const shareBoardNative = async (): Promise<boolean> => {
    if (typeof navigator === "undefined") {
      return false;
    }

    const exportCanvas = renderBoardToExportCanvas();
    if (!exportCanvas) {
      return false;
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      exportCanvas.toBlob((b) => resolve(b), "image/png"),
    );
    if (!blob) {
      return false;
    }

    const file = new File([blob], `myboard-${Date.now()}.png`, { type: "image/png" });
    const shareUrl = typeof window !== "undefined" ? window.location.href : undefined;
    const shareData: ShareData = {
      title: "MyBoard",
      text: t("share.screenshot"),
      url: shareUrl,
      files: [file],
    };
    if (navigator.share && navigator.canShare?.({ files: [file] })) {
      await navigator.share(shareData);
      return true;
    }
    return false;
  };

  const onFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    if(!canEdit)return;
    const file = event.target.files?.[0];
    const imgCanvas = imgCanvasRef.current;
    if (!file || !imgCanvas) {
      return;
    }

    beginNetworkOp();
    try {
      await insertImageFromFile(file, imgCanvas, {
        getBoardContainerWidth: () => boardContainerRef.current?.clientWidth ?? 0,
        getFallbackCanvasWidth: () => Math.floor(window.innerWidth * 0.8),
        onRecalcHeight: () => recalcDocumentHeightRef.current?.(),
        onRequestSave: () => requestSaveRef.current?.(),
        getLastInsertedImage: () => lastInsertedImageRef.current,
        setLastInsertedImage: (im) => {
          lastInsertedImageRef.current = im;
        },
      });
    } catch (err) {
      console.warn("Не удалось вставить изображение в Storage / на холст:", err);
      bumpNetworkError();
    } finally {
      endNetworkOp();
      event.target.value = "";
    }
  };

  const topChromePx = isMobileViewport
    ? STUDIO_CONSOLE_MOBILE_HEADER_PX
    : STUDIO_CONSOLE_HEIGHT_PX;

  const boardChrome = boardChromeFromAppearance(appearance);

  useEffect(() => {
    if (!canvasesReady) {
      return;
    }
    const img = imgCanvasRef.current;
    if (!img) {
      return;
    }
    const bg = appearance.comfort ? "#faf8f3" : appearance.inverted ? "#0a0a0a" : "#ffffff";
    img.set("backgroundColor", bg);
    img.requestRenderAll();
  }, [appearance.comfort, appearance.inverted, canvasesReady]);

  return (
    <section
      className={cn(
        "fixed inset-0 h-full w-full max-w-full overflow-hidden",
        appearance.comfort ? "bg-[#eae5d6]" : appearance.inverted ? "bg-zinc-950" : "bg-gray-50",
      )}
    >
      <StudioConsole
        roomRole={roomRole}
        activeTool={activeTool}
        pencilColor={pencilColor}
        pencilWidth={pencilWidth}
        isImageDeleteMode={isImageDeleteMode}
        isSavingToDrawings={isSavingToDrawings}
        saveSuccessTick={saveSuccessTick}
        isProcessing={isProcessing}
        networkErrorTick={networkErrorTick}
        onBackgroundNetworkError={bumpNetworkError}
        textFontSize={textFontSize}
        textFontFamily={textFontFamily}
        textColor={textColor}
        onTextFont={handleTextFontChange}
        collabRoomId={collabRoomId}
        collabParticipants={collabParticipants}
        roomFull={roomFull}
        maxRoomParticipants={MAX_ROOM_PARTICIPANTS}
        fileInputRef={fileInputRef}
        boardChrome={boardChrome}
        boardContentWidthClass={BOARD_CONTENT_WIDTH_CLASS}
        boardToolbarMaxClass="w-fit max-w-full shrink-0"
        canUndo={canEdit&&canUndo}
        canRedo={canEdit&&canRedo}
        onRedo={() => void performRedo()}
        onUndo={() => {
          void performUndo();
        }}
        onMyBoardInvert={() => {
          setAppearance((a) => ({ ...a, inverted: !a.inverted }));
        }}
        onMyBoardComfort={() => {
          setAppearance((a) =>
            a.comfort ? { inverted: false, comfort: false } : { ...a, comfort: true }
          );
        }}
        onNewDocument={handleNewDocument}
        onPrepareUpdate={async()=>{
          if(!isOwner)return;
          const img=imgCanvasRef.current,text=textCanvasRef.current,draw=drawCanvasRef.current;
          if(!img||!text||!draw||isLoadingDrawingRef.current)throw new Error("Document is not ready");
          clearTextEditingVisuals();
          // Await the IndexedDB transaction before navigation. Do not depend on
          // a network save or clear any browser storage during an app update.
          await persistSnapshotLocally(snapshotFromCanvases(img,text,draw),{pendingSync:true});
        }}
        onPaletteColor={handlePaletteColor}
        onPencil={()=>{
          clearTextEditingVisuals();
          isImageDeleteModeRef.current=false;setIsImageDeleteMode(false);
          activeToolRef.current="pencil";setActiveTool("pencil");
        }}
        onPencilWidthChange={(nextWidth) => {
          pencilWidthRef.current=nextWidth;
          setPencilWidth(nextWidth);
        }}
        onPan={() => {
          clearTextEditingVisuals();
          isImageDeleteModeRef.current = false;
          setIsImageDeleteMode(false);
          const next = activeToolRef.current === "pan" ? "pencil" : "pan";
          activeToolRef.current = next;
          setActiveTool(next);
        }}
        onShape={(shape) => {
          clearTextEditingVisuals();
          isImageDeleteModeRef.current = false;
          setIsImageDeleteMode(false);
          if(shape==="wave"){pencilWidthRef.current=1;setPencilWidth(1);}
          activeToolRef.current = shape;
          setActiveTool(shape);
        }}
        onEraser={() => {
          clearTextEditingVisuals();
          isImageDeleteModeRef.current = false;
          setIsImageDeleteMode(false);
          activeToolRef.current = "eraser";
          setActiveTool("eraser");
        }}
        onTextSize={(px) => {
          handleFontSizeChange(px);
        }}
        onAddText={addText}
        onAddImage={() => {
          clearTextEditingVisuals();
          openFileDialog();
        }}
        onToggleImageDelete={() => {
          setIsImageDeleteMode((prev) => {
            clearTextEditingVisuals();
            const next = !prev;
            isImageDeleteModeRef.current = next;
            return next;
          });
        }}
        defaultWorkName={defaultWorkName}
        onSaveToDatabase={(name, copy) => {
          clearTextEditingVisuals();
          return saveToSupabase(name, copy);
        }}
        onExportBoard={async (format) => {
          clearTextEditingVisuals();
          await exportBoardDocument(format);
        }}
        onShareBoard={shareBoardNative}
        onExportProject={exportPortableProject}
        onImportProject={() => projectInputRef.current?.click()}
        onImportPdf={() => pdfInputRef.current?.click()}
        onFileChange={onFileSelected}
      />

      <input ref={pdfInputRef} type="file" accept=".pdf,application/pdf" onChange={onPdfSelected} className="hidden" />
      <input ref={projectInputRef} type="file" accept=".myboard,application/json" onChange={importPortableProject} className="hidden" />
      <div
        ref={documentViewportRef}
        data-myboard-viewport
        dir="ltr"
        className="relative h-full w-full min-w-0 overflow-auto overscroll-contain"
        style={{ paddingTop: `${topChromePx}px` }}
      >
        <div
          className={cn(
            "mx-auto flex justify-center px-3 pb-8 pt-4",
            isMobileViewport ? "w-max min-w-full max-w-none" : cn("w-full", BOARD_OUTER_MAX_CLASS),
          )}
        >
          <div
            ref={boardContainerRef}
            className={cn(
              BOARD_WIDTH_CLASS,
              appearance.comfort
                ? "border-stone-300 bg-[#faf8f3]"
                : appearance.inverted
                  ? "border-zinc-700 bg-zinc-950"
                  : "border-gray-200 bg-white",
            )}
            style={{ height: `${canvasHeight}px`, width: canvasDisplayWidth ?? undefined, flexShrink: 0 }}
          >
            <canvas ref={imgCanvasElementRef} className="absolute inset-0 z-[1]" />
            <canvas
              ref={textCanvasElementRef}
              className={`absolute inset-0 z-[2] ${isImageDeleteMode ? "pointer-events-none" : "pointer-events-auto"}`}
            />
            <canvas
              ref={drawCanvasElementRef}
              className={`absolute inset-0 z-[3] ${isImageDeleteMode ? "pointer-events-none" : "pointer-events-auto"}`}
            />
            {!canEdit&&<div data-testid="read-only-board" aria-label={t("invite.role.viewer")} className="absolute inset-0 z-[28] touch-pan-x touch-pan-y" />}
            <ShapeHandles canvas={canvasesReady?drawCanvasRef.current:null} enabled={canEdit&&activeTool!=="pan"&&!isImageDeleteMode&&activeTool!=="eraser"&&!roomFull} moveLabel={t("shape.move")} rotateLabel={t("shape.rotate")} />
            <svg ref={shapePreviewSvgRef} className="pointer-events-none absolute inset-0 z-[24] h-full w-full" preserveAspectRatio="none" aria-hidden="true">
              <path ref={shapePreviewPathRef} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div
              className="pointer-events-none absolute inset-0 z-[25]"
              aria-hidden
            >
              {cursors.map((c) => (
                <div
                  key={c.senderId}
                  className="absolute -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `${c.xPct * 100}%`, top: `${c.yPct * 100}%` }}
                >
                  <div
                    className="h-2.5 w-2.5 rounded-full border-2 border-white shadow"
                    style={{ backgroundColor: c.color }}
                  />
                  <div
                    className="mt-0.5 max-w-[7rem] truncate rounded px-1 py-0.5 text-[10px] text-white shadow"
                    style={{ backgroundColor: c.color }}
                  >
                    {c.name}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {activeTool==="pan" && !isImageDeleteMode && <div
        data-testid="document-pan-surface"
        aria-label={t("tools.pan")}
        className="absolute inset-x-0 bottom-0 z-[50] touch-none cursor-grab active:cursor-grabbing"
        style={{top:topChromePx}}
        onPointerDown={e=>{
          if(!e.isPrimary||e.button!==0)return;
          const viewport=documentViewportRef.current;if(!viewport)return;
          e.preventDefault();
          panDragRef.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e=>{
          const d=panDragRef.current,viewport=documentViewportRef.current;
          if(!d||!viewport||d.id!==e.pointerId)return;
          e.preventDefault();
          viewport.scrollLeft=d.left+d.x-e.clientX;
          viewport.scrollTop=d.top+d.y-e.clientY;
        }}
        onPointerUp={()=>{panDragRef.current=null;}}
        onPointerCancel={()=>{panDragRef.current=null;}}
        onLostPointerCapture={()=>{panDragRef.current=null;}}
      />}
    </section>
  );
}
