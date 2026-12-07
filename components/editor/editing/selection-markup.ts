import type { PDFDocumentProxy } from "pdfjs-dist";
import { stablePageId } from "@/lib/pdf/geometry";
import { vectorFromRegions } from "@/lib/editing/markup-geometry";
import { pageToLocal, type Edits, type Frame } from "@/lib/editing/model";
import { addBatch, setTool } from "@/stores/editing";

export async function markSelection(pdf: PDFDocumentProxy, kind: "highlight" | "underline" | "strike", signal: AbortSignal, captured?: Range, workingIds?: readonly string[]) {
  const selection = window.getSelection();
  const range = captured ?? (selection?.rangeCount ? selection.getRangeAt(0) : undefined);
  if (!range || range.collapsed) return false;
  const root = range.startContainer.parentElement?.closest(".pdfViewer");
  if (!root?.contains(range.endContainer)) return false;
  const rects = Array.from(range.getClientRects()).filter(({width,height})=>width>.5 && height>.5);
  const additions: Edits = Object.fromEntries((await Promise.all(Array.from(root.querySelectorAll<HTMLDivElement>(".page[data-page-number]")).map(async (element) => {
    const box = (element.querySelector(".textLayer") ?? element).getBoundingClientRect();
    if (!box.width || !box.height) return null;
    const clipped = rects.map((rect)=>({
      left:Math.max(rect.left,box.left), top:Math.max(rect.top,box.top),
      right:Math.min(rect.right,box.right), bottom:Math.min(rect.bottom,box.bottom),
    })).filter((r)=>r.right-r.left>1 && r.bottom-r.top>1 && r.bottom-r.top<box.height*.9);
    if (!clipped.length) return null;
    const index=Number(element.dataset.pageNumber)-1;
    const page=await pdf.getPage(index+1);
    const viewport=page.getViewport({ scale:1 });
    const regions: Frame[] = [];
    for (const rect of clipped) {
      const [x,y]=viewport.convertToPdfPoint((rect.left-box.left)*viewport.width/box.width,(rect.top-box.top)*viewport.height/box.height);
      const [right,bottom]=viewport.convertToPdfPoint((rect.right-box.left)*viewport.width/box.width,(rect.bottom-box.top)*viewport.height/box.height);
      const frame={x,y,width:0,height:0,angle:page.rotate};
      const size=pageToLocal(frame,{x:right,y:bottom});
      if (regions.some((old)=>Math.abs(old.x-x)<.4 && Math.abs(old.y-y)<.4 && Math.abs(old.width-size.x)<.4 && Math.abs(old.height-size.y)<.4)) continue;
      regions.push({...frame,width:size.x,height:size.y});
    }
    if (!regions.length) return null;
    return [workingIds?.[index] ?? stablePageId(pdf.fingerprints[0] ?? "active",page), {index,rotation:page.rotate,objects:[vectorFromRegions(kind,regions,page.rotate)]}] as const;
  }))).filter((item)=>item!==null));
  if (signal.aborted || !Object.keys(additions).length) return false;
  selection?.removeAllRanges();
  setTool("select");
  addBatch(additions);
  return true;
}

