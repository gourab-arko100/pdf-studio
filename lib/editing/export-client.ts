import type { PDFDocumentProxy } from "pdfjs-dist";
import { loadDocument } from "../pdf/engine";
import type { ExportRequest } from "./export-worker";
import { PAGE_PLAN, normalizeRotation, type SourceInfo } from "../management/pages";
import type { FormField } from "./forms";
import type { Edits } from "./model";

type Message =
  | {kind:"native";font:string;size:number}
  | { kind: "progress" | "error"; message: string }
  | { kind: "inspected"; signed: boolean; fields: FormField[]; source:SourceInfo }
  | { kind: "done"; buffer: ArrayBuffer };

function workerRequest<T>(
  request: ExportRequest, signal: AbortSignal,
  accept: (message: Message) => T | undefined, progress?: (text: string) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker("/pdf-engine/edit-worker.mjs", { type: "module" });
    function cleanup() { worker.terminate(); signal.removeEventListener("abort", abort); }
    function fail(error: Error) { cleanup(); reject(error); }
    function abort() { fail(new DOMException("Operation cancelled", "AbortError")); }
    worker.onmessage = ({ data }: MessageEvent<Message>) => {
      if (data.kind === "error") { fail(new Error(data.message)); return; }
      if (data.kind === "progress") { progress?.(data.message); return; }
      const result = accept(data);
      if (result !== undefined) { cleanup(); resolve(result); }
    };
    worker.onerror = () => fail(new Error("The local editing worker could not start. Reload the page and try again."));
    worker.onmessageerror = () => fail(new Error("The editing worker sent an unreadable response."));
    signal.addEventListener("abort", abort, { once: true });
    try { worker.postMessage(request); } catch (cause) {
      fail(cause instanceof Error ? cause : new Error("Unable to send the document to the editing worker."));
    }
  });
}

export function inspectPdf(file: Blob, signal: AbortSignal) {
  return workerRequest({ operation: "inspect", file }, signal, (response) =>
    response.kind === "inspected" ? { signed: response.signed, fields: response.fields, source:response.source } : undefined);
}

export function probeNative(file:Blob,index:number,before:string,signal:AbortSignal,after?:string){
  return workerRequest({operation:"native",file,index,before,after},signal,(result)=>result.kind==="native"?result:undefined);
}

export async function buildEditedPdf(
  file: File, original: PDFDocumentProxy, edits: Edits, signal: AbortSignal, progress: (message: string) => void, flatten = false,
) {
  const result = await buildPdfBlob({operation:"export",file,edits,flatten},signal,progress);
  const bytes = await result.arrayBuffer();
  signal.throwIfAborted();
  progress("Reopening and verifying the edited PDF…");
  const task = loadDocument(bytes);
  const abort = () => { void task.destroy().catch(() => {}); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    const reopened = await task.promise;
    const plan=edits[PAGE_PLAN]?.plan;
    if (reopened.numPages !== (plan?.pages.length ?? original.numPages)) throw new Error("Export verification found a different page count.");
    const check = plan ? plan.pages.map((_,i)=>i+1) : new Set([1, original.numPages, ...Object.values(edits).filter((page) => page.objects.length).map(({ index }) => index + 1)]);
    for (const number of check) {
      signal.throwIfAborted();
      const after=await reopened.getPage(number);
      const activeKey=plan?.pages[number-1]?.id;
      const objects=activeKey?edits[activeKey]?.objects:Object.values(edits).find((entry)=>entry.index===number-1&&entry.objects.some(({kind})=>kind==="searchable"||kind==="native"))?.objects;
      const textEdits=objects?.filter((item)=>item.kind==="native"||item.kind==="searchable")??[];
      if(textEdits.length){
        const extracted=(await after.getTextContent()).items.flatMap((item)=>"str" in item?[item.str]:[]).join(" ").replace(/\s+/g," ");
        for(const item of textEdits){
          const expected=item.kind==="native"?[item.after]:item.lines.map(({text})=>text.trim());
          if(!expected.every((text)=>extracted.includes(text.replace(/\s+/g," "))))throw new Error(`Export verification could not extract the added text on page ${number}.`);
        }
      }
      const entry=plan?.pages[number-1];
      if(entry){
        const {crop,media}=entry;
        const expected=[Math.max(crop.x,media.x),Math.max(crop.y,media.y),Math.min(crop.x+crop.width,media.x+media.width),Math.min(crop.y+crop.height,media.y+media.height)];
        if(normalizeRotation(after.rotate)!==normalizeRotation(entry.rotation)||after.userUnit!==entry.userUnit||after.view.some((value,i)=>Math.abs(value-expected[i])>.01)) throw new Error(`Exported page ${number} has unexpected geometry.`);
        continue;
      }
      const before=await original.getPage(number);
      if (before.rotate !== after.rotate || before.userUnit !== after.userUnit ||
          before.view.some((value, index) => Math.abs(value - after.view[index]) > 0.001)) {
        throw new Error(`Export verification found changed geometry on page ${number}.`);
      }
    }
    return result;
  } finally {
    signal.removeEventListener("abort", abort);
    await task.destroy();
  }
}


export async function buildPdfBlob(request: Exclude<ExportRequest,{operation:"inspect"}>, signal:AbortSignal, progress?:(text:string)=>void) {
  const bytes=await workerRequest(request,signal,(response)=>response.kind==="done"?response.buffer:undefined,progress);
  signal.throwIfAborted();
  return new Blob([bytes],{type:"application/pdf"});
}
