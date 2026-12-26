import * as fabric from "fabric";
import type { CanvasSnapshot } from "./drawingsApi";
import { MAX_PROJECT_BYTES } from "./portableBoard";

/** Render all pages before opening a new draft. A failed import leaves the old board intact. */
export async function importPdfSnapshot(file: File): Promise<CanvasSnapshot> {
  if (file.size > 20 * 1024 * 1024) throw new Error("PDF exceeds 20 MB");
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: "/pdfjs/cmaps/", cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/", wasmUrl: "/pdfjs/wasm/",
    isEvalSupported: false,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 8) throw new Error("PDF exceeds 8 pages");
    const boardWidth = 653;
    const objects: Record<string, unknown>[] = [];
    let y = 20, bytes = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(1300 / base.width, 1800 / base.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      const actualScale = (boardWidth - 24) / canvas.width;
      if (y + canvas.height * actualScale > 8000) throw new Error("PDF too tall for one board");
      await page.render({ canvas, viewport, background: "white" }).promise;
      const src = canvas.toDataURL("image/png");
      bytes += src.length;
      if (bytes > MAX_PROJECT_BYTES - 1024 * 1024) throw new Error("Rendered PDF exceeds project size limit");
      const image = await fabric.FabricImage.fromURL(src);
      image.set({ originX: "left", originY: "top", left: 12, top: y, scaleX: actualScale, scaleY: actualScale });
      objects.push({ ...image.toObject() });
      image.dispose();
      y += canvas.height * actualScale + 20;
      canvas.width = 1; canvas.height = 1;
      page.cleanup();
    }
    return {
      canvasWidth: boardWidth, canvasHeight: Math.ceil(y), savedAt: new Date().toISOString(),
      imgLayer: { objects }, textLayer: { objects: [] }, drawLayer: { objects: [] },
    };
  } finally {
    await task.destroy();
  }
}
