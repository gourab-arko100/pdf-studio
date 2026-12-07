import { Zip, ZipPassThrough } from "fflate";
import { buildPdfBlob, inspectPdf } from "../editing/export-client";
import { loadDocument } from "../pdf/engine";
import { PAGE_PLAN, sourcePages, type PagePlan } from "./pages";
import type { Edits } from "../editing/model";

export const cleanStem = (name:string) => name.trim().replace(/\.(pdf|jpe?g|png|webp|zip)$/i,"").replace(/[\\/:*?"<>|\x00-\x1f]/g,"_") || "PDF-Studio";
export const asPDF = (blob:Blob,name:string) => new File([blob],cleanStem(name)+".pdf",{type:"application/pdf"});
export const withPlan = (edits:Edits,plan:PagePlan):Edits => ({...edits,[PAGE_PLAN]:{index:0,rotation:0,objects:[],plan}});

export async function validateResult(blob:Blob, expected:number, signal:AbortSignal) {
  const bytes=await blob.arrayBuffer();
  signal.throwIfAborted();
  const task=loadDocument(bytes);
  const abort=()=>{void task.destroy().catch(()=>{});};
  signal.addEventListener("abort",abort,{once:true});
  try{
    const doc=await task.promise;
    if(doc.numPages!==expected)throw new Error("The PDF has an unexpected number of output pages.");
    await doc.getPage(1);
    if(expected>1)await doc.getPage(expected);
  }finally{
    signal.removeEventListener("abort",abort);
    await task.destroy();
  }
}

export async function pickPages(file:Blob,groups:number[][],prefix:string,signal:AbortSignal,progress:(text:string)=>void) {
  const {source}=await inspectPdf(file,signal);
  if(source.restriction)throw new Error(`Splitting and extraction are restricted for PDFs with ${source.restriction}.`);
  const mainId="split-source";
  const pages=sourcePages(source,mainId);
  const outputs:File[]=[];
  const errors:string[]=[];
  for(const [index,group] of groups.entries()){
    signal.throwIfAborted();
    progress(`Exporting group ${index+1} of ${groups.length}…`);
    try{
      const selected=group.map((number)=>pages[number-1]);
      if(!selected.length||selected.some((page)=>!page))throw new Error("A requested page is missing.");
      const pdf=await buildPdfBlob({operation:"export",file,edits:withPlan({}, {mainId,pages:selected})},signal);
      await validateResult(pdf,selected.length,signal);
      outputs.push(asPDF(pdf,groups.length===1?prefix:`${cleanStem(prefix)}-${index+1}`));
    }catch(cause){
      signal.throwIfAborted();
      errors.push(`Group ${index+1}: ${cause instanceof Error?cause.message:"export failed"}`);
    }
  }
  return {outputs,errors};
}

export async function zipFiles(files:readonly File[],prefix:string,signal:AbortSignal) {
  if(!files.length)throw new Error("There are no files to package.");
  if(files.length>65535||files.reduce((total,file)=>total+file.size+1024,0)>0xffffffff){
    throw new Error("These files exceed the ZIP format limit. Download individual outputs or package smaller batches.");
  }
  const chunks:BlobPart[]=[];
  let error:Error|null=null;
  const zip=new Zip((cause,data)=>{
    if(cause)error=cause;
    else chunks.push(data.slice().buffer as ArrayBuffer);
  });
  let finished=false;
  try{
    const seen=new Set<string>();
    for(const file of files){
      signal.throwIfAborted();
      const dot=file.name.lastIndexOf(".");
      const stem=cleanStem(dot>0?file.name.slice(0,dot):file.name);
      const ext=dot>0?file.name.slice(dot):"";
      let name=stem+ext,counter=2;
      while(seen.has(name.toLowerCase()))name=`${stem}-${counter++}${ext}`;
      seen.add(name.toLowerCase());
      const entry=new ZipPassThrough(name);
      zip.add(entry);
      const reader=file.stream().getReader();
      try{
        for(;;){
          signal.throwIfAborted();
          const {done,value}=await reader.read();
          if(done)break;
          entry.push(value,false);
        }
        entry.push(new Uint8Array(),true);
        if(error)throw error;
      }finally{await reader.cancel().catch(()=>{});}
    }
    zip.end();
    if(error)throw error;
    finished=true;
    return new File(chunks,cleanStem(prefix)+".zip",{type:"application/zip"});
  }finally{if(!finished)zip.terminate();}
}

