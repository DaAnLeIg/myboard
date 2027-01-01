import type { CanvasSnapshot } from "./drawingsApi";
import { parseShapeModel, SHAPE_MODEL_KEY } from "./shapeModel";
import {ERASE_MASK_KEY,parseEraseMask} from "./eraseMaskModel";

/** Versioned, self-contained, editable backup; no remote URLs or board identity on import. */
export const MAX_PROJECT_BYTES = 30 * 1024 * 1024;
const LAYERS = ["imgLayer", "textLayer", "drawLayer"] as const;
const TYPES = new Set(["image", "path", "textbox", "itext", "i-text", "text", "rect", "circle", "ellipse", "line", "polygon", "polyline", "triangle"]);
const DATA_IMAGE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
type Obj = Record<string, unknown>;
function record(value: unknown): Obj {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid project object");
  return value as Obj;
}
export function projectObjects(layer: unknown): Obj[] {
  const objects = record(layer).objects;
  if (!Array.isArray(objects)) throw new Error("Invalid layer");
  return objects.map(record);
}
function inspect(value: unknown, depth = 0): void {
  if (depth > 12) throw new Error("Project nesting is too deep");
  if (typeof value === "number" && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) throw new Error("Invalid numeric value");
  if (typeof value === "string" && value.length > MAX_PROJECT_BYTES) throw new Error("Project data is too large");
  if (Array.isArray(value)) {
    if (value.length > 200000) throw new Error("Project list too long");
    for (const item of value) inspect(item, depth + 1);
  } else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) throw new Error("Unsafe project property");
      inspect(item, depth + 1);
    }
  }
}
function checkObject(obj: Obj): void {
  const type = String(obj.type ?? "").toLowerCase();
  for (const key of ["width", "height", "left", "top", "fontSize", "strokeWidth", "scaleX", "scaleY"]) {
    const v = obj[key];
    if (v !== undefined && (typeof v !== "number" || Math.abs(v) > 32768)) throw new Error("Invalid object geometry");
  }
  if (!TYPES.has(type)) throw new Error("Unsupported object type");
  if(obj[ERASE_MASK_KEY]!=null&&!parseEraseMask(obj[ERASE_MASK_KEY]))throw new Error("Invalid erasure mask");
  if(obj[ERASE_MASK_KEY]!=null)delete obj[SHAPE_MODEL_KEY];
  if(obj[SHAPE_MODEL_KEY]!==undefined && (type!=="path"||!parseShapeModel(obj[SHAPE_MODEL_KEY])))throw new Error("Invalid shape model");
  if (type === "image" && (typeof obj.src !== "string" || !DATA_IMAGE.test(obj.src))) throw new Error("Image is not embedded");
  if (type !== "image" && obj.src != null) throw new Error("Unexpected source");
  for (const key of ["fill", "stroke", "backgroundColor", "textBackgroundColor", "shadow", "clipPath"]) {
    if (obj[key] != null && typeof obj[key] !== "string") throw new Error("Unsupported object styling");
  }
  if (Array.isArray(obj.filters) && obj.filters.length || obj.resizeFilter != null || obj.clipPath != null) throw new Error("Unsupported image filters");
  // Fabric may enliven a custom object-valued property by its type. Permit only
  // the native scalar/list data structures used by this board.
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || typeof v !== "object") continue;
    if (["path", "styles", "strokeDashArray", "points", "filters"].includes(k)) {
      const rejectTypes = (x: unknown): void => {
        if (x && typeof x === "object") {
          if ("type" in x || "src" in x || "source" in x) throw new Error("Unsupported nested object");
          for (const val of Object.values(x)) rejectTypes(val);
        }
      };
      rejectTypes(v);
    } else throw new Error("Unsupported nested property: " + k);
  }
}

export function freshBoardIdentity(snapshot: CanvasSnapshot, newId: () => string): CanvasSnapshot {
  const next = JSON.parse(JSON.stringify(snapshot)) as CanvasSnapshot;
  for (const layer of LAYERS) for (const obj of projectObjects(next[layer])) {
    obj.mbCollabId = newId();
    delete obj.id;
    delete obj.mbDeleted;
    delete obj.mbUpdatedAt;
  }
  next.savedAt = new Date().toISOString();
  return next;
}

export function validatePortableBoard(input: unknown): { name: string; snapshot: CanvasSnapshot } {
  inspect(input);
  const raw = record(input);
  if (raw.format !== "myboard" || raw.version !== 1) throw new Error("Unsupported MyBoard project version");
  const s = record(raw.snapshot);
  const w = s.canvasWidth, h = s.canvasHeight;
  if (typeof w !== "number" || typeof h !== "number" || !Number.isInteger(w) || !Number.isInteger(h)
      || w < 1 || h < 1 || w > 8192 || h > 8192 || w * h > 16_000_000) throw new Error("Project dimensions exceed safe limits");
  const snapshot: CanvasSnapshot = {
    canvasWidth: w, canvasHeight: h, savedAt: new Date().toISOString(),
    imgLayer: { objects: [] }, textLayer: { objects: [] }, drawLayer: { objects: [] },
  };
  let count = 0;
  for (const layer of LAYERS) {
    const objects = projectObjects(s[layer]);
    count += objects.length;
    if (count > 5000) throw new Error("Too many board objects");
    for (const obj of objects) {
      checkObject(obj);
      delete obj.mbStoragePath;
      delete obj.crossOrigin;
    }
    snapshot[layer] = { version: "7.0.0", objects };
  }
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 120) : "";
  return { name: name || "MyBoard", snapshot };
}

export function makePortableBoard(name: string, snapshot: CanvasSnapshot): string {
  const input = { format: "myboard", version: 1, name, snapshot };
  const validated = validatePortableBoard(JSON.parse(JSON.stringify(input)));
  const data = JSON.stringify({ format: "myboard", version: 1, ...validated });
  if (new Blob([data]).size > MAX_PROJECT_BYTES) throw new Error("Project exceeds 30 MB");
  return data;
}
