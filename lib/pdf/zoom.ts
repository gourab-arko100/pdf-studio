import type { PDFViewer } from "pdfjs-dist/types/web/pdf_viewer.component";
import { useView } from "@/stores/view";

export function setZoom(viewer: PDFViewer, zoom: string) {
  if (!viewer.pagesCount) return;
  if (zoom === "page-width" || zoom === "page-fit") {
    viewer.currentScaleValue = zoom;
    useView.setState({ zoom });
    return;
  }
  const numeric = Number(zoom);
  if (!Number.isFinite(numeric)) return;
  const scale = Math.min(4, Math.max(0.25, numeric));
  viewer.currentScale = scale;
  useView.setState({ zoom: String(scale) });
}

