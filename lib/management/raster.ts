import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { loadDocument } from "../pdf/engine";
import { prepareImage } from "../editing/images";
import type { ImageSource } from "./image-pdf";

export type ImageFormat="png"|"jpeg"|"webp";
export interface RasterResult { image:Blob; width:number; height:number; pageWidth:number;pageHeight:number }

export async function withPdf<T>(file:Blob,signal:AbortSignal,run:(pdf:PDFDocumentProxy)=>Promise<T>) {
  const bytes=await file.arrayBuffer();
  signal.throwIfAborted();
  const task=loadDocument(bytes);
  task.onPassword=()=>{void task.destroy().catch(()=>{});};
  const abort=()=>{void task.destroy().catch(()=>{});};
  signal.addEventListener("abort",abort,{once:true});
  try{return await run(await task.promise);}
  finally{signal.removeEventListener("abort",abort);await task.destroy().catch(()=>{});}
}

function encode(canvas:HTMLCanvasElement, format:ImageFormat, quality:number) {
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob((blob)=>{
    if(!blob || blob.type!==`image/${format}`) reject(new Error(`This browser could not encode ${format.toUpperCase()}.`));
    else resolve(blob);
  },`image/${format}`,quality));
}

export async function renderImage(pdf:PDFDocumentProxy,pageNumber:number,dpi:number,format:ImageFormat,quality:number,signal:AbortSignal):Promise<RasterResult> {
  signal.throwIfAborted();
  if(!Number.isFinite(dpi)||dpi<36||dpi>1200)throw new Error("Enter a DPI value between 36 and 1,200.");
  const page=await pdf.getPage(pageNumber);
  signal.throwIfAborted();
  const natural=page.getViewport({scale:1});
  const viewport=page.getViewport({scale:dpi/72});
  const width=Math.ceil(viewport.width),height=Math.ceil(viewport.height);
  if(width>16384||height>16384||width*height>32_000_000)throw new Error("This page exceeds the canvas memory budget at that DPI. Lower the resolution.");
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=height;
  let task:RenderTask|undefined;
  const abort=()=>task?.cancel();
  try{
    const context=canvas.getContext("2d");
    if(!context)throw new Error("The browser could not allocate the render canvas.");
    task=page.render({canvas,viewport,background:"#ffffff",annotationMode:1});
    signal.addEventListener("abort",abort,{once:true});
    await task.promise;
    signal.throwIfAborted();
    const image=await encode(canvas,format,quality);
    signal.throwIfAborted();
    return {image,width,height,pageWidth:natural.width,pageHeight:natural.height};
  }finally{
    signal.removeEventListener("abort",abort);
    canvas.width=0;canvas.height=0;
    page.cleanup();
  }
}

function jpegOrientation(bytes:ArrayBuffer) {
  const view=new DataView(bytes), size=view.byteLength;
  if(size<4||view.getUint16(0)!==0xffd8)return 1;
  for(let p=2;p+4<size;){
    const marker=view.getUint16(p),length=view.getUint16(p+2);
    if(marker===0xffda||length<2||p+length+2>size)return 1;
    if(marker===0xffe1&&length>=16&&view.getUint32(p+4)===0x45786966&&view.getUint16(p+8)===0){
      const end=p+length+2;
      const start=p+10;
      const order=view.getUint16(start);
      if(order!==0x4949&&order!==0x4d4d)return 1;
      const little=order===0x4949;
      const offset=start+view.getUint32(start+4,little);
      if(offset+2>end)return 1;
      const count=view.getUint16(offset,little);
      for(let i=0;i<count&&offset+2+(i+1)*12<=end;i++){
        const entry=offset+2+i*12;
        if(view.getUint16(entry,little)===0x112){
          const orientation=view.getUint16(entry+8,little);
          return orientation>=1&&orientation<=8?orientation:1;
        }
      }
    }
    p+=length+2;
  }
  return 1;
}

export async function conversionImage(file:File):Promise<ImageSource> {
  if(jpegOrientation(await file.slice(0,256*1024).arrayBuffer())===1)return prepareImage(file);
  const bitmap=await createImageBitmap(file,{imageOrientation:"from-image"});
  const canvas=document.createElement("canvas");
  const {width,height}=bitmap;
  try{
    if(width>16384||height>16384||width*height>32_000_000)throw new Error("Image orientation correction exceeds the browser canvas budget.");
    canvas.width=width;canvas.height=height;
    const context=canvas.getContext("2d");
    if(!context)throw new Error("Image orientation correction is unavailable.");
    context.drawImage(bitmap,0,0);
    return {image:await encode(canvas,"png",1),format:"png",width,height};
  }finally{bitmap.close();canvas.width=0;canvas.height=0;}
}

