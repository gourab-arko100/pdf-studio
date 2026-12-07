import type { PDFPageProxy } from "pdfjs-dist";

export function stablePageId(documentId: string, page: PDFPageProxy) {
  const ref = page.ref;
  return `${documentId}:${ref ? `${ref.num}:${ref.gen}` : page.pageNumber}`;
}

/** PDF user space is independent of zoom, rotation and device pixel ratio. */
export function pageGeometry(page: PDFPageProxy, cssScale: number, rotation = page.rotate) {
  const viewport = page.getViewport({ scale: cssScale, rotation });
  return {
    viewport,
    toDocument: (x: number, y: number) => viewport.convertToPdfPoint(x, y),
    toCss: (x: number, y: number) => viewport.convertToViewportPoint(x, y),
  };
}

