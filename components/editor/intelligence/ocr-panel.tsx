import { useEffect,useRef,useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Button } from "@/components/ui/button";
import { OcrEngine, classifyPage, fullRegion, recognizePage, type Preset, type Region } from "@/lib/intelligence/ocr";
import type { OcrLanguage,OcrLine,OcrPage } from "@/lib/intelligence/ocr-model";
import { addBatch,addObject,clearRecognition,putRecognition,setTool,useEditing } from "@/stores/editing";
import { useView } from "@/stores/view";
import { stablePageId } from "@/lib/pdf/geometry";
import { parseRanges } from "@/lib/management/pages";
import { localToPage,newText,type Edits } from "@/lib/editing/model";
import { downloadOriginal } from "@/lib/pdf/files";
import { cleanStem } from "@/lib/management/client";
import { PageThumb } from "../management/page-thumb";

type Mode="ocr"|"extract";
const stageNames:Record<string,string>={
  "loading tesseract core":"Loading OCR WebAssembly","initializing tesseract":"Initializing recognition",
  "loading language traineddata":"Loading local language model","initializing api":"Preparing language",
  "recognizing text":"Recognizing text",
};

export default function OcrPanel({mode,pdf,ids,current,selected,fileName,close,go}:{
  mode:Mode;pdf:PDFDocumentProxy;ids?:readonly string[];current:number;selected?:number[];fileName:string;close:()=>void;go:(page:number)=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const machine=useRef<OcrEngine|null>(null);
  const operation=useRef<AbortController|null>(null);
  const mounted=useRef(false);
  const start=useRef<{x:number;y:number}|null>(null);
  const [language,setLanguage]=useState<OcrLanguage>("eng");
  const [scope,setScope]=useState(selected?.length?"selected":"current");
  const [range,setRange]=useState("");
  const [dpi,setDpi]=useState(220);
  const [preset,setPreset]=useState<Preset>("standard");
  const [invert,setInvert]=useState(false);
  const [region,setRegion]=useState<Region>(fullRegion);
  const [kind,setKind]=useState("");
  const [ratio,setRatio]=useState(0.75);
  const [progress,setProgress]=useState("");
  const [percent,setPercent]=useState(0);
  const [busy,setBusy]=useState(false);
  const [errors,setErrors]=useState<string[]>([]);
  const [failed,setFailed]=useState<number[]>([]);
  const [message,setMessage]=useState("");
  const [source,setSource]=useState(mode==="ocr"?"ocr":"original");
  const [separators,setSeparators]=useState(true);
  const [preview,setPreview]=useState("");
  const [payload,setPayload]=useState<object|null>(null);
  const [lineQuery,setLineQuery]=useState("");
  const [editLine,setEditLine]=useState<string|null>(null);
  const [transcription,setTranscription]=useState("");
  const entries=useEditing((state)=>state.current);
  const showRegions=useView((state)=>state.showOcr);
  const records=Object.values(entries).filter((entry)=>entry.ocr).sort((a,b)=>a.index-b.index);

  useEffect(()=>{
    dialog.current?.showModal();
    mounted.current=true;
    const engine=new OcrEngine();
    machine.current=engine;
    let active=true;
    if(mode==="ocr")void pdf.getPage(current).then((page)=>{
      const view=page.getViewport({scale:1});
      if(active)setRatio(view.width/view.height);
      return classifyPage(page);
    }).then(({kind,characters})=>{
      if(active)setKind(`${kind} · ${characters} selectable characters (estimate)`);
    }).catch(()=>{if(active)setKind("Page classification is unavailable.");});
    return ()=>{active=false;mounted.current=false;operation.current?.abort();void engine.stop();};
  },[current,mode,pdf]);

  function pages(){
    if(scope==="selected"&&selected?.length)return selected;
    if(scope==="range")return parseRanges(range,pdf.numPages).flat();
    return scope==="all"?Array.from({length:pdf.numPages},(_,i)=>i+1):[current];
  }
  async function recognize(retry?:number[]){
    if(operation.current||!machine.current)return;
    let numbers:number[];
    try{numbers=retry??pages();}catch(cause){setErrors([cause instanceof Error?cause.message:"Invalid page range."]);return;}
    const controller=new AbortController();
    const engine=machine.current;
    operation.current=controller;
    setBusy(true);setErrors([]);setMessage("");setFailed([]);setPercent(0);
    const completed:{page:OcrPage;index:number;rotation:number}[]=[];
    const missed:number[]=[];
    try{
      for(const [ordinal,number] of numbers.entries()){
        controller.signal.throwIfAborted();
        try{
          const page=await pdf.getPage(number);
          const id=ids?.[number-1]??stablePageId(pdf.fingerprints[0]??"active",page);
          const report=(stage:string,fraction:number)=>{
            if(mounted.current&&!controller.signal.aborted){
              setProgress(`Page ${number} · ${ordinal+1} of ${numbers.length} · ${stageNames[stage]??stage}`);
              setPercent(Math.round(Math.max(0,Math.min(1,fraction))*100));
            }
          };
          const result=await recognizePage(engine,pdf,number,id,language,dpi,scope==="region"?region:fullRegion,preset,invert,controller.signal,report);
          completed.push({page:result,index:number-1,rotation:page.rotate});
        }catch(cause){
          controller.signal.throwIfAborted();
          missed.push(number);
          if(mounted.current)setErrors((old)=>[...old,`Page ${number}: ${cause instanceof Error?cause.message:"recognition failed"}`]);
        }
      }
    }catch{
      if(mounted.current&&controller.signal.aborted)setMessage("Recognition cancelled. Completed pages are kept.");
    }finally{
      if(mounted.current){
        putRecognition(completed);
        setFailed(missed);setBusy(false);setProgress("");
        if(!controller.signal.aborted)setMessage(`Recognition finished for ${completed.length} page(s).`);
      }
      operation.current=null;
    }
  }

  async function assemble(outputSource=source){
    const chosen=mode==="ocr"?records.map(({index})=>index+1):pages();
    const texts:{page:number;source:string;text:string;regions?:OcrLine[];confidence?:number}[]=[];
    for(const number of chosen){
      const page=await pdf.getPage(number);
      const key=ids?.[number-1]??stablePageId(pdf.fingerprints[0]??"active",page);
      if(outputSource==="ocr"){
        const result=entries[key]?.ocr;
        if(!result)continue;
        texts.push({page:number,source:"ocr",text:result.lines.map(({text})=>text).join("\n"),regions:result.lines,confidence:result.confidence});
      }else{
        const content=await page.getTextContent();
        let value="";
        for(const part of content.items){
          if(!("str" in part))continue;
          value+=part.str+(part.hasEOL?"\n":" ");
        }
        texts.push({page:number,source:"pdf",text:value.trim()});
      }
    }
    return {text:texts.map((item)=>(separators?`Page ${item.page} · ${item.source}\n`:"")+item.text).join("\n\n"),json:{version:1,pages:texts}};
  }
  async function textAction(action:"preview"|"copy"|"txt"|"json"){
    try{
      const result=await assemble();
      if(!result.text.trim())throw new Error("There is no text for the selected source and pages.");
      if(action==="preview"){setPreview(result.text);setPayload(result.json);}
      else if(action==="copy"){await navigator.clipboard.writeText(result.text);setMessage("Text copied.");}
      else downloadOriginal(new File([action==="json"?JSON.stringify(result.json,null,2):result.text],
        `${cleanStem(fileName)}-${source}.${action}`,{type:action==="json"?"application/json":"text/plain"}));
    }catch(cause){setErrors([cause instanceof Error?cause.message:"Text is unavailable."]);}
  }
  async function searchable(){
    try{
      const additions:Record<string,Edits[string]>={};
      let skipped=0;
      let excluded=0;
      for(const [key,entry] of Object.entries(entries)){
        const recognized=entry.ocr;
        if(!recognized||!recognized.lines.length)continue;
        if(recognized.existingText||entry.objects.some((item)=>item.kind==="searchable")||
          (await (await pdf.getPage(entry.index+1)).getTextContent()).items.some((item)=>"str" in item&&item.str.trim())){
          skipped++;continue;
        }
        // Skip crops or partly clipped lines. Keep original vector content and visible graphics.
        const currentPage=await pdf.getPage(entry.index+1);
        const [left,bottom,right,top]=currentPage.view;
        const supported=recognized.lines.filter(({text,frame})=>{
          if(!/^[\x20-\x7e]+$/.test(text.trim())||frame.width<.5||frame.height<.6)return false;
          return [localToPage(frame,0,0),localToPage(frame,frame.width,0),
            localToPage(frame,0,frame.height),localToPage(frame,frame.width,frame.height)].every(({x,y})=>
              x>=left-.5&&x<=right+.5&&y>=bottom-.5&&y<=top+.5);
        });
        excluded+=recognized.lines.length-supported.length;
        if(!supported.length){skipped++;continue;}
        additions[key]={index:entry.index,rotation:entry.rotation,objects:[{
          kind:"searchable",id:crypto.randomUUID(),x:0,y:0,width:0,height:0,angle:0,opacity:0,lines:supported,
        }]};
      }
      const count=Object.keys(additions).length;
      if(count){addBatch(additions);setTool("read");}
      setMessage(count?`Invisible text added on ${count} page(s). Export the edited PDF to save it.${skipped?` ${skipped} page(s) skipped.`:""}${excluded?` ${excluded} unsupported or clipped line(s) omitted.`:""}`:
        "No eligible new text layer. Pages with selectable text, an existing layer, or Bengali-only recognition were skipped.");
    }catch(cause){setErrors([cause instanceof Error?cause.message:"Unable to create a searchable layer."]);}
  }
  function revise(record:OcrPage,line:OcrLine,index:number,rotation:number){
    putRecognition([{page:{...record,lines:record.lines.map((old)=>old.id===line.id?{...old,text:transcription}:old)},index,rotation}]);
    setEditLine(null);
  }
  function replace(record:OcrPage,line:OcrLine,index:number){
    const base=newText(line.frame);
    addObject(record.id,index,{...base,kind:"replace",text:line.text,source:line.text,cover:"#ffffff",size:Math.max(5,line.frame.height*.75),
      family:/[\u0980-\u09ff]/u.test(line.text)?"Bengali":"Sans"});
    go(index+1);close();
  }
  function pointer(event:React.PointerEvent<HTMLDivElement>){
    const bounds=event.currentTarget.getBoundingClientRect();
    return {x:Math.max(0,Math.min(1,(event.clientX-bounds.left)/bounds.width)),y:Math.max(0,Math.min(1,(event.clientY-bounds.top)/bounds.height))};
  }
  return <dialog ref={dialog} className="studio-dialog organizer utility" aria-label={mode==="ocr"?"Recognize text":"Extract text"}
    onCancel={(event)=>{event.preventDefault();close();}}>
    <header className="dialog-heading"><h2>{mode==="ocr"?"Recognize text":"Extract text"}</h2><Button onClick={close}>Close tool</Button></header>
    {kind&&<p>{kind}</p>}
    <div className="manage-panel">
      <label>Pages<select aria-label="Recognition pages" value={scope} disabled={busy} onChange={(event)=>setScope(event.target.value)}>
        <option value="current">Current page</option>{selected?.length&&<option value="selected">Selected pages</option>}
        <option value="all">All pages</option><option value="range">Page range</option>{mode==="ocr"&&<option value="region">Draw region on current page</option>}
      </select></label>
      {scope==="range"&&<label>Page range<input value={range} disabled={busy} placeholder="1-3, 5" onChange={(event)=>setRange(event.target.value)}/></label>}
      {mode==="ocr"?<>
        <label>OCR language<select aria-label="OCR language" value={language} disabled={busy} onChange={(event)=>setLanguage(event.target.value as OcrLanguage)}>
          <option value="eng">English</option><option value="ben">Bengali</option><option value="eng+ben">English + Bengali</option>
        </select></label>
        <label>Preprocessing<select value={preset} disabled={busy} onChange={(event)=>setPreset(event.target.value as Preset)}>
          <option value="standard">Standard document</option><option value="faded">Faded document</option><option value="contrast">High contrast</option><option value="low">Low-quality scan</option>
        </select></label>
        <label>OCR DPI<input type="number" min="72" max="400" value={dpi} disabled={busy} onChange={(event)=>setDpi(Math.max(72,Math.min(400,Number(event.target.value)||72)))}/></label>
        <label><input type="checkbox" checked={invert} disabled={busy} onChange={(event)=>setInvert(event.target.checked)}/> Invert input</label>
        {scope==="region"&&<div className="crop-preview ocr-crop" style={{aspectRatio:ratio}} aria-label="Draw OCR area"
          onPointerDown={(event)=>{if(busy)return;start.current=pointer(event);event.currentTarget.setPointerCapture(event.pointerId);}}
          onPointerMove={(event)=>{if(!start.current)return;const a=start.current,b=pointer(event);
            if(Math.abs(a.x-b.x)>.01&&Math.abs(a.y-b.y)>.01)setRegion({left:Math.min(a.x,b.x),top:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)});}}
          onPointerUp={()=>{start.current=null;}} onPointerCancel={()=>{start.current=null;}}>
          <PageThumb pdf={pdf} number={current} limit={400}/>
          <span style={{left:`${region.left*100}%`,top:`${region.top*100}%`,width:`${region.width*100}%`,height:`${region.height*100}%`}}/>
        </div>}
        <Button variant="primary" disabled={busy} onClick={()=>void recognize()}>Start OCR</Button>
        {busy&&<Button onClick={()=>operation.current?.abort()}>Cancel OCR</Button>}
        {!!failed.length&&<Button disabled={busy} onClick={()=>void recognize(failed)}>Retry failed pages</Button>}
      </>:<label>Text source<select aria-label="Text source" value={source} onChange={(event)=>setSource(event.target.value)}>
        <option value="original">Original PDF text</option><option value="ocr">OCR text</option>
      </select></label>}
      <label><input type="checkbox" checked={separators} onChange={(event)=>setSeparators(event.target.checked)}/> Page separators</label>
      {mode==="extract"&&<Button onClick={()=>void textAction("preview")}>Preview text</Button>}
      <Button onClick={()=>void textAction("copy")}>Copy text</Button><Button onClick={()=>void textAction("txt")}>Download TXT</Button>
      <Button onClick={()=>void textAction("json")}>Download JSON</Button>
    </div>
    {progress&&<div role="status">{progress} <progress aria-label="Recognition progress" value={percent} max="100"/> {percent}%</div>}
    {message&&<p role="status">{message}</p>}
    {errors.length>0&&<ul aria-label="Recognition errors" className="utility-errors">{errors.map((error,index)=><li key={index}>{error}</li>)}</ul>}
    {mode==="ocr"&&records.length>0&&<>
      <div className="manage-actions">
        <Button onClick={()=>useView.setState({showOcr:!showRegions})}>{showRegions?"Hide regions":"Show regions"}</Button>
        <Button onClick={clearRecognition}>Clear OCR results</Button>
        <Button onClick={()=>void searchable()}>Make Searchable PDF</Button>
      </div>
      <p>Recognition may contain errors. Searchable export adds eligible Latin text invisibly and skips pages that already contain selectable text. Bengali transcription is available in TXT and JSON.</p>
      <label>Filter recognized lines<input value={lineQuery} onChange={(event)=>setLineQuery(event.target.value)}/></label>
      <div className="ocr-lines">{records.map(({ocr,index,rotation})=>ocr&&<section key={ocr.id}>
        <h3>Page {index+1} · {ocr.language} · confidence {ocr.confidence.toFixed(1)}</h3>
        {ocr.lines.filter(({text})=>text.toLowerCase().includes(lineQuery.toLowerCase())).map((line)=><div className="ocr-line" key={line.id}>
          {editLine===line.id?<><textarea aria-label="Recognized transcription" value={transcription} onChange={(event)=>setTranscription(event.target.value)}/>
            <Button onClick={()=>revise(ocr,line,index,rotation)}>Save transcription</Button></>:<span>{line.text}</span>}
          <small>Confidence {line.confidence.toFixed(1)}</small>
          <div className="manage-actions"><Button onClick={()=>{useView.setState({showOcr:true,ocrFocus:{page:ocr.id,frame:line.frame}});go(index+1);close();}}>Locate</Button>
          <Button onClick={()=>{setEditLine(line.id);setTranscription(line.text);}}>Edit transcription</Button>
          <Button onClick={()=>replace(ocr,line,index)}>Visual replace</Button></div>
        </div>)}
      </section>)}</div>
    </>}
    {!!payload&&<pre className="text-extraction-preview" aria-label="Extracted text preview">{preview}</pre>}
  </dialog>;
}

