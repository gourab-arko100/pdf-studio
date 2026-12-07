import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { stablePageId } from "@/lib/pdf/geometry";
import { addObject, flushDraft, removeSelection, selectObject, setTool, useEditing } from "@/stores/editing";
import { isImage, isVector, localToPage, newText, pageToLocal, type EditObject, type Frame, type Point, type SignatureObject, type VectorObject } from "@/lib/editing/model";
import type { prepareImage } from "@/lib/editing/images";
import { FormWidgets } from "./form-widgets";
import type { FormField } from "@/lib/editing/forms";
import { ObjectArt } from "./object-art";
import { isVectorTool, type VectorKind } from "@/lib/editing/markup";
import { vectorFromPoints } from "@/lib/editing/markup-geometry";
import { useView } from "@/stores/view";

export type PendingImage = Awaited<ReturnType<typeof prepareImage>>;
type ActiveGesture = { kind: "move" | "resize" | "rotate"; object: EditObject; start: Point } | { kind: "cover"; start: Point } | { kind: "vector"; tool: VectorKind; points: Point[] };
export type TextHit = { frame: Frame; text: string; cssSize: number };

function documentMatrix(frame: Frame, viewport: ReturnType<PDFPageProxy["getViewport"]>) {
  const [x, y] = viewport.convertToViewportPoint(frame.x, frame.y);
  const u = localToPage(frame, 1, 0);
  const v = localToPage(frame, 0, 1);
  const [ux, uy] = viewport.convertToViewportPoint(u.x, u.y);
  const [vx, vy] = viewport.convertToViewportPoint(v.x, v.y);
  return `matrix(${ux-x} ${uy-y} ${vx-x} ${vy-y} ${x} ${y})`;
}

function coverFrame(start: Point, end: Point, angle: number): Frame {
  const axes = { ...start, angle, width: 0, height: 0 };
  const delta = pageToLocal(axes, end);
  return {
    ...localToPage(axes, Math.min(0, delta.x), Math.min(0, delta.y)),
    angle, width: Math.abs(delta.x), height: Math.abs(delta.y),
  };
}

function PageOverlay({ page, pageId, element, pending, signature, fields, placed, notify, native }: {
  page: PDFPageProxy; pageId: string; element: HTMLDivElement; pending: PendingImage | null; signature: SignatureObject | null; fields?: FormField[]; placed: () => void; notify: (message: string) => void; native?:(index:number,id:string,hit:TextHit)=>void;
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const tool = useEditing((state) => state.tool);
  const objects = useEditing((state) => state.current[pageId]?.objects);
  const selection = useEditing((state) => state.selection?.page === pageId ? state.selection : null);
  const draft = useEditing((state) => state.selection?.page === pageId ? state.draft : null);
  const scale = useView((state) => state.scale);
  const extra = useEditing((state)=>state.extra);
  const ocr=useEditing((state)=>state.current[pageId]?.ocr);
  const showOcr=useView((state)=>state.showOcr);
  const selectedOcr=useView((state)=>state.ocrFocus?.page===pageId?state.ocrFocus.frame:null);
  const searchFocus=useView((state)=>state.searchFocus?.page===pageId?state.searchFocus.frame:null);
  const [mark, setMark] = useState<VectorObject | null>(null);
  const [hit, setHit] = useState<TextHit | null>(null);
  const [cover, setCover] = useState<Frame | null>(null);
  const gesture = useRef<ActiveGesture | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const viewport = page.getViewport({ scale: 1 });
  const grip = Math.min(18, 6 / Math.max(0.25, scale * viewport.scale * page.userUnit));

  useEffect(() => {
    const layer = document.createElement("div");
    layer.className = "studio-page-host";
    const attach = () => { if (layer.parentNode !== element) element.append(layer); };
    attach();
    const observer = new MutationObserver(attach);
    observer.observe(element, { childList: true });
    queueMicrotask(() => { if (layer.isConnected) setHost(layer); });
    return () => { observer.disconnect(); layer.remove(); };
  }, [element]);

  function point(clientX: number, clientY: number): Point {
    const box = svg.current!.getBoundingClientRect();
    const [x, y] = viewport.convertToPdfPoint(
      (clientX - box.left) * viewport.width / box.width,
      (clientY - box.top) * viewport.height / box.height,
    );
    return { x, y };
  }

  function detect(clientX: number, clientY: number): TextHit | null {
    const target = document.elementsFromPoint(clientX, clientY)
      .map((node) => node.closest<HTMLElement>('.textLayer span[role="presentation"]'))
      .find((node) => node && element.contains(node) && node.textContent?.trim());
    if (!target) return null;
    const box = target.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    const frame = coverFrame(point(box.left - 1, box.top - 1), point(box.right + 1, box.bottom + 1), viewport.rotation);
    return { frame, text: target.textContent ?? "", cssSize: Math.max(4, Math.min(96, frame.height * .86)) };
  }

  function startObject(event: React.PointerEvent<SVGElement>, kind: "move" | "resize" | "rotate", object: EditObject) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    flushDraft();
    selectObject({ page: pageId, id: object.id }, event.shiftKey || extra.includes(object.id) || selection?.id === object.id && extra.length > 0);
    svg.current?.focus({ preventScroll: true });
    gesture.current = { kind, object, start: point(event.clientX, event.clientY) };
    svg.current?.setPointerCapture(event.pointerId);
  }

  if (!host) return null;
  const active = tool !== "read";
  const primary = objects?.find(({id})=>id===selection?.id);
  return createPortal(<svg ref={svg} className={`studio-overlay tool-${tool}`} data-edit-page={page.pageNumber} data-active-tool={active ? tool : undefined}
    viewBox={`0 0 ${viewport.width} ${viewport.height}`} preserveAspectRatio="none" tabIndex={-1}
    aria-label={`Editing layer for page ${page.pageNumber}`}
    onPointerDown={(event) => {
      if (!active || event.button !== 0) return;
      const anchor = point(event.clientX, event.clientY);
      const frame = { ...anchor, angle: viewport.rotation, width: Math.min(175, viewport.width / page.userUnit / 2), height: 27 };
      if (tool === "select") { flushDraft(); selectObject(null); return; }
      event.preventDefault();
      if (tool === "whiteout") {
        gesture.current = { kind: "cover", start: anchor };
        setCover({ ...frame, width: 0, height: 0 });
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
      if (isVectorTool(tool)) {
        gesture.current = { kind: "vector", tool, points: [anchor] };
        setMark(vectorFromPoints(tool,[anchor],viewport.rotation));
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
      if (tool === "note") addObject(pageId,page.pageNumber-1,{ ...frame, width:22,height:22,kind:"note",id:crypto.randomUUID(),opacity:1,color:"#ffdd68",text:"New note",expanded:false });
      if (tool === "signature" && signature) {
        addObject(pageId,page.pageNumber-1,{...signature,...anchor,id:crypto.randomUUID(),angle:viewport.rotation});
        placed();
      }
      if (tool === "text") addObject(pageId, page.pageNumber - 1, newText(frame));
      if(tool==="native"){
        const region=detect(event.clientX,event.clientY);
        if(region)native?.(page.pageNumber-1,pageId,region);
        else notify("Choose a selectable original text run for native editing.");
        return;
      }
      if (tool === "replace") {
        const line=ocr?.lines.find(({frame})=>{const local=pageToLocal(frame,anchor);return local.x>=0&&local.y>=0&&local.x<=frame.width&&local.y<=frame.height;});
        const region = detect(event.clientX, event.clientY) ?? (line?{frame:line.frame,text:line.text,cssSize:line.frame.height*.8}:null);
        if (!region) { notify("No selectable text here. Use Whiteout or Add text for scanned pages."); return; }
        notify("");
        setHit(null);
        const text = newText(region.frame);
        addObject(pageId, page.pageNumber - 1, {
          ...text, kind: "replace", source: region.text, text: region.text, family:/[\u0980-\u09ff]/u.test(region.text)?"Bengali":"Sans",
          cover: "#ffffff", size: region.cssSize,
        });
      }
      if (tool === "image" && pending) {
        const width = Math.min(frame.width, pending.width, pending.height ? 180 * pending.width / pending.height : frame.width);
        const aspect = pending.width / pending.height;
        addObject(pageId, page.pageNumber - 1, {
          ...frame, id: crypto.randomUUID(), kind: "image", width, height: width / aspect,
          image: pending.image, format: pending.format, opacity: 1, aspect, locked: true,
        });
        placed();
      }
    }}
    onPointerMove={(event) => {
      if (tool === "replace"||tool==="native") setHit(detect(event.clientX, event.clientY));
      const current = gesture.current;
      if (!current) return;
      const end = point(event.clientX, event.clientY);
      if (current.kind === "vector") {
        const last=current.points[current.points.length-1];
        if (current.tool==="pen" && Math.hypot(end.x-last.x,end.y-last.y)>.65) current.points.push(end);
        setMark(vectorFromPoints(current.tool,current.tool==="pen" ? current.points : [current.points[0],end],viewport.rotation,event.shiftKey && !["pen","line","arrow"].includes(current.tool)));
        return;
      }
      if (current.kind === "cover") { setCover(coverFrame(current.start, end, viewport.rotation)); return; }
      const object = current.object;
      let next: EditObject;
      if (current.kind === "move") next = { ...object, x: object.x + end.x - current.start.x, y: object.y + end.y - current.start.y };
      else if (current.kind === "resize") {
        const start = pageToLocal(object, current.start);
        const delta = pageToLocal(object, end);
        const width = Math.max(5, object.width + delta.x - start.x);
        const height = Math.max(5, object.height + delta.y - start.y);
        next = { ...object, width, height: isImage(object) && object.locked ? width / object.aspect : object.kind === "circle" || event.shiftKey ? width * object.height / object.width : height };
      } else {
        const center = localToPage(object, object.width / 2, object.height / 2);
        const delta = (Math.atan2(end.y - center.y, end.x - center.x) - Math.atan2(current.start.y - center.y, current.start.x - center.x)) * 180 / Math.PI;
        const angle = (object.angle + delta + 720) % 360;
        const anchor = localToPage({ ...center, angle, width: 0, height: 0 }, -object.width / 2, -object.height / 2);
        next = { ...object, ...anchor, angle };
      }
      useEditing.setState({ draft: next });
    }}
    onPointerUp={(event) => {
      const current = gesture.current;
      if (!current) return;
      gesture.current = null;
      if (current.kind === "vector") {
        const end=point(event.clientX,event.clientY);
        const object=vectorFromPoints(current.tool,current.tool==="pen" ? [...current.points,end] : [current.points[0],end],viewport.rotation,event.shiftKey && !["pen","line","arrow"].includes(current.tool));
        if (current.tool==="pen" || Math.max(object.width,object.height)>2) addObject(pageId,page.pageNumber-1,object);
        setMark(null);
        return;
      }
      if (current.kind === "cover") {
        const frame = coverFrame(current.start, point(event.clientX, event.clientY), viewport.rotation);
        if (frame.width >= 3 && frame.height >= 3) addObject(pageId, page.pageNumber - 1, {
          ...frame, id: crypto.randomUUID(), kind: "whiteout", cover: "#ffffff", opacity: 1,
        });
        setCover(null);
      } else flushDraft();
    }}
    onLostPointerCapture={() => {
      if (!gesture.current) return;
      gesture.current = null;
      setCover(null);
      setMark(null);
      useEditing.setState({ draft: null });
    }}
    onPointerLeave={() => { if (tool === "replace"||tool==="native") setHit(null); }}>
    {showOcr&&ocr?.lines.flatMap((line)=>line.words.map((word,index)=><rect className="ocr-word" key={line.id+index} transform={documentMatrix(word.frame,viewport)} width={word.frame.width} height={word.frame.height}><title>{word.text} · confidence {word.confidence.toFixed(1)}</title></rect>))}
    {(searchFocus||selectedOcr)&&<rect className="ocr-focus" transform={documentMatrix((searchFocus||selectedOcr)!,viewport)} width={(searchFocus||selectedOcr)!.width} height={(searchFocus||selectedOcr)!.height}/>}
    {objects?.map((base) => {
      if(base.kind==="native"||base.kind==="searchable")return null;
      const inGroup = !!selection && extra.includes(base.id);
      const object = draft?.id === base.id ? draft : inGroup && draft && primary ? {...base,x:base.x+draft.x-primary.x,y:base.y+draft.y-primary.y} : base;
      const chosen = selection?.id === object.id || inGroup;
      const erasable = tool === "eraser" && (isVector(object) || object.kind === "note");
      return <g key={object.id} transform={documentMatrix(object, viewport)} data-edit-object={object.kind}
        data-object-id={object.id} data-selected={chosen || undefined}>
        <ObjectArt object={object} />
        {(tool === "select" || erasable) && <rect className={chosen ? "object-hit selected-outline" : "object-hit"}
          x={-2} y={-2} width={object.width+4} height={object.height+4}
          aria-label={`Select ${object.kind} object`} role="button" tabIndex={0}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectObject({ page: pageId, id: object.id }); } }}
          onPointerDown={(event) => {
            if (erasable) { event.stopPropagation(); selectObject({page:pageId,id:object.id}); removeSelection(); setTool("eraser"); }
            else startObject(event, "move", object);
          }} />}
        {selection?.id === object.id && !extra.length && tool === "select" && <>
          <circle className="edit-grip" data-handle="resize" cx={object.width} cy={object.height} r={grip}
            onPointerDown={(event) => startObject(event, "resize", object)} />
          {(isImage(object) || isVector(object) || object.kind === "signature" || object.kind === "watermark") && <circle className="edit-grip rotation-grip" data-handle="rotate" cx={object.width / 2} cy={-grip * 2} r={grip}
            onPointerDown={(event) => startObject(event, "rotate", object)} />}
        </>}
      </g>;
    })}
    {fields && tool==="read" && <FormWidgets page={page} fields={fields}/>}
    {mark && <g transform={documentMatrix(mark,viewport)}><ObjectArt object={mark}/></g>}
    {(tool === "replace"||tool==="native") && hit && <rect className="detected-text" transform={documentMatrix(hit.frame, viewport)}
      width={hit.frame.width} height={hit.frame.height} />}
    {cover && <rect className="detected-text" transform={documentMatrix(cover, viewport)} width={cover.width} height={cover.height} />}
  </svg>, host);
}

function MountedPage(props: { workingId?:string; pdf: PDFDocumentProxy; element: HTMLDivElement; pending: PendingImage | null; signature: SignatureObject | null; fields?: FormField[]; placed: () => void; notify: (message: string) => void; native?:(index:number,id:string,hit:TextHit)=>void }) {
  const { pdf, element } = props;
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  useEffect(() => {
    let active = true;
    void pdf.getPage(Number(element.dataset.pageNumber)).then((value) => { if (active) setPage(value); }).catch(() => {});
    return () => { active = false; };
  }, [pdf, element]);
  if (!page) return null;
  return <PageOverlay {...props} page={page} pageId={props.workingId ?? stablePageId(pdf.fingerprints[0] ?? "active", page)} />;
}

export function PageOverlays({ pdf, surfaceRef, pending, signature, fields, placed, notify, workingIds, native }: {
  workingIds?: readonly string[]; pdf: PDFDocumentProxy; surfaceRef: React.RefObject<HTMLDivElement | null>; pending: PendingImage | null; signature: SignatureObject | null; fields?: FormField[]; placed: () => void; notify: (message: string) => void; native?:(index:number,id:string,hit:TextHit)=>void;
}) {
  const [visible, setVisible] = useState<HTMLDivElement[]>([]);
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const observed = new Set<HTMLDivElement>();
    const active = new Set<HTMLDivElement>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const element = entry.target as HTMLDivElement;
        if (entry.isIntersecting && observed.has(element)) active.add(element);
        else active.delete(element);
      }
      setVisible([...active]);
    }, { root: surface.parentElement, rootMargin: "240px 100px" });
    const scan = () => {
      const pages = new Set(surface.querySelectorAll<HTMLDivElement>(":scope > .page[data-page-number]"));
      for (const element of observed) if (!pages.has(element)) {
        observer.unobserve(element); observed.delete(element); active.delete(element);
      }
      for (const element of pages) if (!observed.has(element)) { observed.add(element); observer.observe(element); }
      setVisible([...active]);
    };
    const changes = new MutationObserver(scan);
    changes.observe(surface, { childList: true });
    queueMicrotask(() => { if (surface.isConnected) scan(); });
    return () => { changes.disconnect(); observer.disconnect(); };
  }, [surfaceRef]);
  return visible.map((element) => <MountedPage key={element.dataset.pageNumber} workingId={workingIds?.[Number(element.dataset.pageNumber)-1]} pdf={pdf} element={element} pending={pending} signature={signature} fields={fields} placed={placed} notify={notify} native={native} />);
}

