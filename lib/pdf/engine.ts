import type { PDFDocumentProxy } from "pdfjs-dist";
import { AnnotationEditorType, AnnotationMode, GlobalWorkerOptions, getDocument } from "./runtime/display.mjs";
import type { FindStatus } from "@/lib/pdf/search";
import { useView } from "@/stores/view";

const repairedBuilders = new WeakSet<object>();

export async function createViewer(container: HTMLDivElement, surface: HTMLDivElement, signal: AbortSignal, handlers: {
  ready: () => void; find: (status: FindStatus) => void; renderFailed: () => void;
}) {
  const { EventBus, PDFViewer, PDFFindController, PDFLinkService, ScrollMode, TextLayerBuilder } = await import("pdfjs-dist/web/pdf_viewer.mjs");
  signal.throwIfAborted();
  const builder = TextLayerBuilder.prototype;
  if (!repairedBuilders.has(builder)) {
    repairedBuilders.add(builder);
    const cancel = builder.cancel;
    builder.cancel = function () {
      cancel.call(this);
      // Cancel the old stream before clearing its partial text runs. PDF.js reuses this div.
      this.div.replaceChildren();
    };
  }
  GlobalWorkerOptions.workerSrc = "/pdf-engine/pdf.worker.min.mjs";
  const events = new EventBus();
  const links = new PDFLinkService({ eventBus: events });
  links.externalLinkEnabled = false;
  const find = new PDFFindController({ eventBus: events, linkService: links });
  const options = {
    abortSignal: signal, enableAutoLinking: false,
    container, viewer: surface, eventBus: events, linkService: links, findController: find,
    annotationMode: AnnotationMode.ENABLE, annotationEditorMode: AnnotationEditorType.DISABLE, enablePermissions: true, maxCanvasPixels: 16_777_216,
    imageResourcesPath: "/pdf-engine/images/",
  };
  const viewer = new PDFViewer(options);
  links.setViewer(viewer);
  events.on("pagesinit", () => {
    const {zoom,single}=useView.getState();
    if (single && viewer.scrollMode!==ScrollMode.PAGE) viewer.scrollMode=ScrollMode.PAGE;
    viewer.currentScaleValue = zoom;
    handlers.ready();
  });
  events.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => useView.setState({ page: pageNumber }));
  events.on("scalechanging", ({ scale }: { scale: number }) => useView.setState({ scale }));
  events.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: Omit<FindStatus, "state"> }) => handlers.find({ ...matchesCount, state: 3 }));
  events.on("updatefindcontrolstate", ({ matchesCount, state }: { matchesCount: Omit<FindStatus, "state">; state: number }) => handlers.find({ ...matchesCount, state }));
  events.on("pagerendered", ({ error }: { error?: unknown }) => { if (error) handlers.renderFailed(); });

  const resize = new ResizeObserver(() => {
    const { zoom, total } = useView.getState();
    if (total && (zoom === "page-width" || zoom === "page-fit")) viewer.currentScaleValue = zoom;
  });
  resize.observe(container);

  return {
    viewer, events,
    go(page: number) { viewer.currentPageNumber = page; },
    setSingle(single: boolean) { viewer.scrollMode = single ? ScrollMode.PAGE : ScrollMode.VERTICAL; },
    setDocument(pdf: PDFDocumentProxy) { links.setDocument(pdf); viewer.setDocument(pdf); },
    dispose() {
      resize.disconnect();
      links.setDocument(null);
      // The distribution’s declaration omits its supported null teardown value.
      (viewer.setDocument as (pdf: PDFDocumentProxy | null) => void)(null);
    },
  };
}

export function loadDocument(data: ArrayBuffer) {
  GlobalWorkerOptions.workerSrc = "/pdf-engine/pdf.worker.min.mjs";
  return getDocument({
    data, isEvalSupported: false, enableXfa: false, cMapPacked: true, useSystemFonts: true,
    cMapUrl: "/pdf-engine/cmaps/", standardFontDataUrl: "/pdf-engine/standard_fonts/",
    wasmUrl: "/pdf-engine/wasm/", iccUrl: "/pdf-engine/iccs/",
  });
}
