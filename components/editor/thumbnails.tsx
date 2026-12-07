import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { useView } from "@/stores/view";
import { pageGeometry } from "@/lib/pdf/geometry";

function Thumbnail({ pdf, number, active, go }: {
  pdf: PDFDocumentProxy; number: number; active: boolean; go: (page: number) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const element = button.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "180px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (active) button.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  useEffect(() => {
    const target = canvas.current;
    if (!visible || !target) return;
    let cancelled = false;
    let task: RenderTask | undefined;
    void pdf.getPage(number).then((page) => {
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(100 / base.width, 103 / base.height);
      const { viewport } = pageGeometry(page, scale * Math.min(devicePixelRatio || 1, 2));
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      task = page.render({ canvas: target, viewport, annotationMode: 0 });
      return task.promise;
    }).catch(() => { if (!cancelled) { target.width = 0; target.height = 0; } });
    return () => { cancelled = true; task?.cancel(); target.width = 0; target.height = 0; };
  }, [visible, pdf, number]);

  return <button ref={button} className="thumb" aria-label={`Go to page ${number}`} aria-current={active ? "page" : undefined}
    onClick={() => go(number)}><span className="thumb-preview"><canvas ref={canvas} aria-hidden="true" width={0} height={0} /></span><span>{number}</span></button>;
}

export function Thumbnails({ pdf, go }: { pdf: PDFDocumentProxy; go: (page: number) => void }) {
  const page = useView((state) => state.page);
  // Limit DOM growth for very large documents while keeping the active page mounted.
  const start = Math.max(1, Math.min(page - 70, pdf.numPages - 139));
  const end = Math.min(pdf.numPages, start + 139);
  return <div className="thumb-list">
    {start > 1 && <button className="thumb-jump" onClick={() => go(start - 1)}>Earlier pages</button>}
    {Array.from({ length: end - start + 1 }, (_, index) => {
      const number = start + index;
      return <Thumbnail key={number} pdf={pdf} number={number} active={page === number} go={go} />;
    })}
    {end < pdf.numPages && <button className="thumb-jump" onClick={() => go(end + 1)}>Later pages</button>}
  </div>;
}

