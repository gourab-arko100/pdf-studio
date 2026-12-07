import type { PDFPageProxy } from "pdfjs-dist";
import { OPS } from "../pdf/runtime/display.mjs";
import { renderImage } from "../management/raster";
import { pageToLocal, type Frame } from "../editing/model";
import type { OcrLanguage,OcrLine,OcrPage,OcrWord } from "./ocr-model";

export type Preset="standard"|"faded"|"contrast"|"low";
export interface Region {left:number;top:number;width:number;height:number}
export const fullRegion:Region={left:0,top:0,width:1,height:1};
type Tesseract=typeof import("tesseract.js");
type Worker=Awaited<ReturnType<Tesseract["createWorker"]>>;
type Box={x0:number;y0:number;x1:number;y1:number};

export class OcrEngine{
  private worker:Worker|null=null;
  private language:OcrLanguage|null=null;
  private generation=0;
  private reporter:(stage:string,progress:number)=>void=()=>{};

  async stop(){
    this.generation++;
    const worker=this.worker;
    this.worker=null;this.language=null;
    if(worker)await worker.terminate().catch(()=>{});
  }

  async recognize(image:Blob,language:OcrLanguage,dpi:number,signal:AbortSignal,
    progress:(stage:string,progress:number)=>void){
    if(this.language!==language)await this.stop();
    signal.throwIfAborted();
    const id=this.generation;
    this.reporter=progress;
    const stop=()=>{void this.stop();};
    signal.addEventListener("abort",stop,{once:true});
    const job=(async()=>{
      const {createWorker,OEM,PSM}=await import("tesseract.js");
      if(!this.worker){
        signal.throwIfAborted();
        const origin=location.origin;
        let rejectInitialization:(error:Error)=>void=()=>{};
        const initializationError=new Promise<never>((_,reject)=>{rejectInitialization=reject;});
        const initializing=createWorker(language.split("+"),OEM.LSTM_ONLY,{
          workerPath:origin+"/ocr-engine/worker.min.js",corePath:origin+"/ocr-engine",
          langPath:origin+"/ocr-models",gzip:true,workerBlobURL:false,cacheMethod:"none",
          logger:({status,progress:value})=>{if(id===this.generation)this.reporter(status,value);},
          errorHandler:()=>rejectInitialization(new Error("A required OCR asset could not load.")),
        });
        const worker=await Promise.race([initializing,initializationError]).catch(()=>{
          throw new Error("The local OCR engine could not start. Retry recognition or reload the app.");
        });
        if(signal.aborted||id!==this.generation){await worker.terminate().catch(()=>{});throw new DOMException("OCR cancelled","AbortError");}
        this.worker=worker;this.language=language;
      }
      const worker=this.worker;
      await worker.setParameters({user_defined_dpi:String(dpi),tessedit_pageseg_mode:PSM.AUTO});
      let result=await worker.recognize(image,{}, {text:true,blocks:true});
      if(!result.data.text.trim()){
        signal.throwIfAborted();
        await worker.setParameters({tessedit_pageseg_mode:PSM.SINGLE_BLOCK});
        result=await worker.recognize(image,{}, {text:true,blocks:true});
      }
      signal.throwIfAborted();
      return result.data;
    })();
    let rejectAbort:()=>void=()=>{};
    const abort=new Promise<never>((_,reject)=>{
      rejectAbort=()=>reject(new DOMException("OCR cancelled","AbortError"));
      signal.addEventListener("abort",rejectAbort,{once:true});
      if(signal.aborted)rejectAbort();
    });
    try{return await Promise.race([job,abort]);}
    catch(cause){if(id===this.generation)await this.stop();throw cause;}
    finally{signal.removeEventListener("abort",stop);signal.removeEventListener("abort",rejectAbort);}
  }
}

export async function classifyPage(page:PDFPageProxy){
  const [text,operators]=await Promise.all([page.getTextContent(),page.getOperatorList()]);
  const characters=text.items.flatMap((item)=>"str" in item?[item.str]:[]).join("").replace(/\s/g,"").length;
  const image=operators.fnArray.some((op)=>[OPS.paintImageXObject,OPS.paintInlineImageXObject,OPS.paintImageXObjectRepeat,OPS.paintInlineImageXObjectGroup].includes(op));
  const hidden=operators.fnArray.some((op,i)=>op===OPS.setTextRenderingMode&&operators.argsArray[i]?.[0]===3);
  const kind=characters>=8?image?hidden?"Likely existing OCR layer":"Mixed image and text":"Selectable text":
    image?"Likely scanned page":"Little selectable text";
  return {kind,existingText:characters>=8,characters};
}

async function prepare(blob:Blob,region:Region,preset:Preset,invert:boolean,signal:AbortSignal){
  const image=await createImageBitmap(blob);
  const canvas=document.createElement("canvas");
  const x=Math.max(0,Math.floor(region.left*image.width)),y=Math.max(0,Math.floor(region.top*image.height));
  canvas.width=Math.max(1,Math.min(image.width-x,Math.round(region.width*image.width)));
  canvas.height=Math.max(1,Math.min(image.height-y,Math.round(region.height*image.height)));
  try{
    signal.throwIfAborted();
    const context=canvas.getContext("2d",{willReadFrequently:true});
    if(!context)throw new Error("OCR could not allocate the preprocessing canvas.");
    context.drawImage(image,x,y,canvas.width,canvas.height,0,0,canvas.width,canvas.height);
    if(preset!=="standard"||invert){
      const data=context.getImageData(0,0,canvas.width,canvas.height);
      for(let i=0;i<data.data.length;i+=4){
        const gray=data.data[i]*.299+data.data[i+1]*.587+data.data[i+2]*.114;
        const base=invert?255-gray:gray;
        const enhanced=preset==="contrast"?base<155?0:255:preset==="faded"?(base-160)*1.55+160:preset==="low"?(base-133)*1.24+138:base;
        data.data[i]=data.data[i+1]=data.data[i+2]=enhanced;
      }
      context.putImageData(data,0,0);
    }
    const processed=await new Promise<Blob>((resolve,reject)=>canvas.toBlob((result)=>result?resolve(result):reject(new Error("Could not encode OCR input.")),"image/png"));
    return {processed,x,y};
  }finally{image.close();canvas.width=canvas.height=0;}
}

export function mapOcrBox(page:PDFPageProxy,box:Box,width:number,height:number,offset:{x:number;y:number}):Frame{
  const viewport=page.getViewport({scale:1});
  const map=(x:number,y:number)=>viewport.convertToPdfPoint((x+offset.x)*viewport.width/width,(y+offset.y)*viewport.height/height);
  const [x,y]=map(box.x0,box.y0);
  const [right,bottom]=map(box.x1,box.y1);
  const base={x,y,angle:page.rotate,width:0,height:0};
  const local=pageToLocal(base,{x:right,y:bottom});
  return {...base,width:Math.max(0,local.x),height:Math.max(0,local.y)};
}

export async function recognizePage(engine:OcrEngine,pdf:Parameters<typeof renderImage>[0],number:number,id:string,
  language:OcrLanguage,dpi:number,region:Region,preset:Preset,invert:boolean,signal:AbortSignal,progress:(stage:string,value:number)=>void):Promise<OcrPage>{
  progress("Rendering recognition input",0);
  const page=await pdf.getPage(number);
  const classification=await classifyPage(page);
  const rendered=await renderImage(pdf,number,dpi,"png",1,signal);
  const {processed,x,y}=await prepare(rendered.image,region,preset,invert,signal);
  const data=await engine.recognize(processed,language,dpi,signal,progress);
  const convert=(entry:{text:string;confidence:number;bbox:Box}):OcrWord=>({
    text:entry.text.trim(),confidence:entry.confidence,frame:mapOcrBox(page,entry.bbox,rendered.width,rendered.height,{x,y}),
  });
  const lines:OcrLine[]=[];
  for(const [blockIndex,block] of (data.blocks??[]).entries()){
    for(const [paragraphIndex,paragraph] of block.paragraphs.entries()){
      for(const line of paragraph.lines){
        if(line.text.trim())lines.push({...convert(line),id:crypto.randomUUID(),block:blockIndex,paragraph:paragraphIndex,words:line.words.filter(({text})=>text.trim()).map(convert)});
      }
    }
  }
  return {id,language,confidence:data.confidence,lines,existingText:classification.existingText};
}

