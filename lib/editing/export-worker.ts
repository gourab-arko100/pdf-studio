import { inspectNative } from "../intelligence/native";
import { exportPdf, inspectOriginal } from "./export";
import { optimizePdf } from "../management/compose";
import { imagesToPdf, type ImageSource, type ImageSettings } from "../management/image-pdf";
import type { Edits } from "./model";

export type ExportRequest = {operation:"native";file:Blob;index:number;before:string;after?:string} | { operation: "inspect"|"optimize"; file: Blob } | { operation: "export"; file: Blob; edits: Edits; flatten?: boolean } | { operation: "images"; images: ImageSource[]; settings: ImageSettings };
const endpoint = self as unknown as {
  onmessage: ((event: MessageEvent<ExportRequest>) => void) | null;
  postMessage: (value: unknown, transfer?: Transferable[]) => void;
};
endpoint.onmessage = async ({ data }) => {
  try {
    if(data.operation==="native"){
      endpoint.postMessage({kind:"native",...await inspectNative(data.file,data.index,data.before,data.after)});
      return;
    }
    if (data.operation === "inspect") {
      endpoint.postMessage({ kind: "inspected", ...await inspectOriginal(data.file) });
      return;
    }
    const progress = (message:string) => endpoint.postMessage({kind:"progress",message});
    const bytes = data.operation==="images" ? await imagesToPdf(data.images,data.settings,progress) :
      data.operation==="optimize" ? await optimizePdf(data.file) :
      data.operation==="export" ? await exportPdf(data.file,data.edits,progress,data.flatten) : undefined;
    if(!bytes)throw new Error("Unknown document operation.");
    const buffer = bytes.buffer;
    endpoint.postMessage({ kind: "done", buffer }, [buffer as ArrayBuffer]);
  } catch (cause) {
    endpoint.postMessage({ kind: "error", message: cause instanceof Error ? cause.message : "The operation could not complete." });
  }
};

