export type PaperFormat = "a4" | "a3";
export function planPdfPages(width: number, height: number, paper: PaperFormat) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error("Invalid board dimensions");
  const [pageWidth, pageHeight] = paper === "a4" ? [210, 297] : [297, 420];
  const margin = 10;
  const usableWidth = pageWidth - 2 * margin;
  const usableHeight = pageHeight - 2 * margin;
  const pixelsPerPage = Math.max(1, Math.floor(width * usableHeight / usableWidth));
  const pages = Array.from({ length: Math.ceil(height / pixelsPerPage) }, (_, index) => {
    const top = index * pixelsPerPage;
    const pixelHeight = Math.min(pixelsPerPage, height - top);
    return { top, pixelHeight, mmHeight: pixelHeight * usableWidth / width };
  });
  return { pageWidth, pageHeight, margin, usableWidth, pages };
}
