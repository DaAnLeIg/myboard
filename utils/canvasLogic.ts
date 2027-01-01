import * as fabric from "fabric";
import {prepareRoomPhoto,imageDataUrl} from "./roomPhoto";
import {
  dataUrlToBlob,
  STORAGE_PATH_KEY,
  tryParseStoragePathFromPublicUrl,
  uploadImageBlob,
} from "./imageStorage";

export const SNAPSHOT_IMAGE_PROPS: string[] = [STORAGE_PATH_KEY, "crossOrigin"];

const A4_WIDTH_MM = 210;
const A5_HEIGHT_MM = 210;
export const MIN_IMAGE_WIDTH_RATIO = 0.3;
// Logical millimetres are relative to the 210 mm board, independent of CSS zoom.
export function photoFrame(width:number){
  const side=width*5/A4_WIDTH_MM;
  return {side,vertical:2*side,inner:width-2*side};
}

// The generic right-hand growth gutter must not expand a fitted image after
// each insertion. Recover its original sheet width even on a smaller viewer.
// Allow for rounding of Fabric's serialized scale when a document reopens.
export function fittedPhotoWidth(rect:{left:number;width:number}){
  const sheet=Math.round(rect.left*A4_WIDTH_MM/5);
  return sheet>0 && Math.abs(rect.width-photoFrame(sheet).inner)<0.5 ? sheet : null;
}

void (function registerImageStorageKey() {
  const C = fabric.FabricImage as unknown as { customProperties: string[] };
  if (!C.customProperties) {
    C.customProperties = [];
  }
  if (!C.customProperties.includes(STORAGE_PATH_KEY)) {
    C.customProperties = [...C.customProperties, STORAGE_PATH_KEY];
  }
})();

export function getMinDocumentHeightForWidth(width: number): number {
  return Math.max(320, Math.ceil((width / A4_WIDTH_MM) * A5_HEIGHT_MM));
}

export function assertImageJsonUsesRemoteSrcOnly(imgLayer: { objects?: unknown[] }): void {
  if (!Array.isArray(imgLayer.objects)) {
    return;
  }
  for (const o of imgLayer.objects) {
    if (!o || typeof o !== "object" || (o as { type?: string }).type !== "Image") {
      continue;
    }
    const src = (o as { src?: string }).src;
    if (
      typeof src === "string" &&
      (src.startsWith("data:") || src.startsWith("blob:") || !src.trim())
    ) {
      throw new Error(
        "Слой изображений нельзя сохранить: сначала загрузите картинки в облако (встроенные данные отсутствуют).",
      );
    }
  }
}

/** Патчит JSON для loadFromJSON: CORS, без сброса transform через setSrc. */
export function patchImageLayerForLoad(layer: unknown): Record<string, unknown> {
  if (!layer || typeof layer !== "object") {
    return { objects: [] };
  }
  const clone = JSON.parse(JSON.stringify(layer)) as Record<string, unknown>;
  const list = clone.objects;
  if (!Array.isArray(list)) {
    clone.objects = [];
    return clone;
  }
  for (const o of list) {
    if (o && typeof o === "object" && (o as { type?: string }).type === "Image") {
      const img = o as { src?: string; crossOrigin?: string | null };
      if (img.src && (img.src.startsWith("http://") || img.src.startsWith("https://"))) {
        img.crossOrigin = "anonymous";
      }
    }
  }
  return clone;
}

/**
 * Data/blob URL → Supabase, чтобы в JSON остались только публичные ссылки.
 */
export async function prepareImageLayerForSnapshot(imgCanvas: fabric.Canvas): Promise<void> {
  for (const obj of imgCanvas.getObjects()) {
    if (!(obj instanceof fabric.FabricImage)) {
      continue;
    }
    const src = obj.getSrc();
    if (!src) {
      continue;
    }
    if (src.startsWith("http://") || src.startsWith("https://")) {
      if (!obj.get(STORAGE_PATH_KEY)) {
        const p = tryParseStoragePathFromPublicUrl(src);
        if (p) {
          obj.set(STORAGE_PATH_KEY, p);
        }
      }
      continue;
    }
    if (src.startsWith("data:")) {
      const blob = dataUrlToBlob(src);
      const { publicUrl, storagePath } = await uploadImageBlob(blob, {
        contentType: blob.type,
      });
      const oldWidth = obj.width, oldHeight = obj.height;
      await obj.setSrc(publicUrl, { crossOrigin: "anonymous" });
      obj.set({ [STORAGE_PATH_KEY]: storagePath, crossOrigin: "anonymous",
        scaleX: obj.scaleX * oldWidth / Math.max(1, obj.width),
        scaleY: obj.scaleY * oldHeight / Math.max(1, obj.height),
      });
      obj.setCoords();
      imgCanvas.requestRenderAll();
    } else if (src.startsWith("blob:")) {
      const res = await fetch(src);
      const blob = await res.blob();
      const { publicUrl, storagePath } = await uploadImageBlob(blob, {
        contentType: blob.type,
      });
      const oldWidth = obj.width, oldHeight = obj.height;
      await obj.setSrc(publicUrl, { crossOrigin: "anonymous" });
      obj.set({ [STORAGE_PATH_KEY]: storagePath, crossOrigin: "anonymous",
        scaleX: obj.scaleX * oldWidth / Math.max(1, obj.width),
        scaleY: obj.scaleY * oldHeight / Math.max(1, obj.height),
      });
      obj.setCoords();
      imgCanvas.requestRenderAll();
    }
  }
}

export type InsertImageFromFileContext = {
  getBoardContainerWidth: () => number;
  getFallbackCanvasWidth: () => number;
  onRecalcHeight: () => void;
  onRequestSave: () => void;
  getLastInsertedImage: () => fabric.FabricImage | null;
  setLastInsertedImage: (image: fabric.FabricImage | null) => void;
  uploadPrivate?: (file:File)=>Promise<string>;
};

/**
 * Загрузка файла в Storage, вставка на холст с подбором масштаба и позиции.
 */
export async function insertImageFromFile(
  file: File,
  imgCanvas: fabric.Canvas,
  ctx: InsertImageFromFileContext,
): Promise<void> {
  ctx.onRecalcHeight();

  const ext = file.name.includes(".")
    ? file.name.slice(file.name.lastIndexOf(".") + 1)
    : "png";
  let source: string;
  let storagePath: string | undefined;
  if(ctx.uploadPrivate){
    const preview=await prepareRoomPhoto(file);
    const extension=preview.blob.type==="image/webp"?"webp":preview.blob.type==="image/png"?"png":"jpg";
    const lightweight=new File([preview.blob],"board-photo."+extension,{type:preview.blob.type});
    source=await imageDataUrl(lightweight);
    // The owner and every guest use the exact same derivative, not the original.
    storagePath=await ctx.uploadPrivate(lightweight);
  }else try {
    if (!navigator.onLine) throw new Error("Offline");
    const uploaded = await uploadImageBlob(file, { contentType: file.type || "image/png", extension: ext });
    source = uploaded.publicUrl;
    storagePath = uploaded.storagePath;
  } catch {
    // Data URLs remain valid across reloads, unlike blob URLs.
    source = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  if (imgCanvas.getWidth() <= 1 || imgCanvas.getHeight() <= 1) {
    const measuredWidth = ctx.getBoardContainerWidth() || ctx.getFallbackCanvasWidth();
    const minHeight = getMinDocumentHeightForWidth(measuredWidth);
    imgCanvas.setDimensions({ width: measuredWidth, height: minHeight });
  }

  const image = await fabric.FabricImage.fromURL(source, storagePath ? { crossOrigin: "anonymous" } : {});
  if (storagePath) image.set({ [STORAGE_PATH_KEY]: storagePath, crossOrigin: "anonymous" });
  const frame=photoFrame(imgCanvas.getWidth());
  image.scale(frame.inner / image.width);

  // The active object or the last object in z-order is not necessarily the
  // lowest image, particularly after undo, reordering or opening a saved board.
  const previousBottom=imgCanvas.getObjects().reduce((bottom,obj)=>{
    if(!(obj instanceof fabric.FabricImage)||!obj.visible)return bottom;
    const rect=obj.getBoundingRect();
    return Math.max(bottom,rect.top+rect.height);
  },0);
  const nextTop=previousBottom+frame.vertical;

  const clampImageScaleToBounds = () => {
    const maxWidth = photoFrame(imgCanvas.getWidth()).inner;
    const minWidth = MIN_IMAGE_WIDTH_RATIO * maxWidth;
    const currentWidth = image.getScaledWidth();
    if (currentWidth > maxWidth) {
      image.scaleToWidth(maxWidth);
    } else if (currentWidth < minWidth) {
      image.scaleToWidth(minWidth);
    }
  };

  image.on("scaling", () => {
    const uniformScale = Math.max(image.scaleX ?? 1, image.scaleY ?? 1);
    image.set({
      scaleX: uniformScale,
      scaleY: uniformScale,
    });
    clampImageScaleToBounds();
  });

  image.set({
    originX: "left",
    originY: "top",
    left: frame.side,
    top: nextTop,
    selectable: true,
    evented: true,
  });
  clampImageScaleToBounds();
  imgCanvas.add(image);
  imgCanvas.sendObjectToBack(image);
  imgCanvas.setActiveObject(image);
  ctx.setLastInsertedImage(image);
  imgCanvas.renderAll();
  ctx.onRecalcHeight();
  ctx.onRequestSave();
}
