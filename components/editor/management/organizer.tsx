import { useEffect,useRef,useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import { Button } from "@/components/ui/button";
import { inspectPdf,buildPdfBlob } from "@/lib/editing/export-client";
import { loadDocument } from "@/lib/pdf/engine";
import { downloadOriginal,validatePdf } from "@/lib/pdf/files";
import { applyPagePlan,addBatch,history,useEditing } from "@/stores/editing";
import { newText,type EditText,type Edits } from "@/lib/editing/model";
import { blankPage,cropMargins,displayPoint,movePages,normalizeRotation,parseRanges,presets,sourcePages,visibleSize,
  type PagePlan,type SourceInfo,type WorkingPage } from "@/lib/management/pages";
import { cleanStem,pickPages,withPlan,zipFiles } from "@/lib/management/client";
import { PageThumb } from "./page-thumb";

export type OrganizerPanel="blank"|"import"|"crop"|"numbers"|"extract";
type Panel=OrganizerPanel;
const defaultMargins={left:0,right:0,top:0,bottom:0};
type Placement="before"|"after"|"start"|"end";

export function Organizer({file,original,pdf,info,plan,previewBusy,pageNumber,close,go,open,initialPanel,renderSelected,recognizeSelected}:{
  file:File;original:PDFDocumentProxy;pdf:PDFDocumentProxy;info:SourceInfo;
  initialPanel?:Panel;plan?:PagePlan;previewBusy:boolean;pageNumber:number;close:()=>void;go:(index:number)=>void;open:(file:File)=>void;renderSelected:(pages:number[])=>void;recognizeSelected:(pages:number[])=>void;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const signal=useRef<AbortController|null>(null);
  const importedTask=useRef<PDFDocumentLoadingTask|null>(null);
  const importGeneration=useRef(0);
  const base=original.fingerprints[0]??"active";
  const working=plan ?? {mainId:base,pages:sourcePages(info,base)};
  const {pages}=working;
  const [selected,setSelected]=useState<string[]>(()=>[pages[Math.min(pageNumber,pages.length)-1].id]);
  const active=new Set(selected);
  const chosen=pages.filter(({id})=>active.has(id));
  const anchor=useRef<string|null>(selected[0]);
  const drag=useRef<string|null>(null);
  const [panel,setPanel]=useState<Panel|null>(initialPanel??null);
  const [error,setError]=useState("");
  const [progress,setProgress]=useState("");
  const [workingOutput,setWorkingOutput]=useState(false);
  const [placement,setPlacement]=useState<Placement>("after");
  const [size,setSize]=useState<keyof typeof presets|"Custom">("A4");
  const [width,setWidth]=useState(595.28);
  const [height,setHeight]=useState(841.89);
  const [landscape,setLandscape]=useState(false);
  const [imported,setImported]=useState<{pdf:PDFDocumentProxy;pages:WorkingPage[]}|null>(null);
  const [importSelection,setImportSelection]=useState<number[]>([]);
  const [range,setRange]=useState("");
  const [scope,setScope]=useState("selected");
  const [margins,setMargins]=useState(defaultMargins);
  const [draftRect,setDraftRect]=useState<{left:number;top:number;width:number;height:number}|null>(null);
  const cropStart=useRef<{x:number;y:number}|null>(null);
  const [numberPosition,setNumberPosition]=useState("bottom-center");
  const [numberStart,setNumberStart]=useState(1);
  const [numberSize,setNumberSize]=useState(12);
  const [numberFamily,setNumberFamily]=useState<EditText["family"]>("Sans");
  const [numberColor,setNumberColor]=useState("#202020");
  const [numberOpacity,setNumberOpacity]=useState(1);
  const [numberMargin,setNumberMargin]=useState(24);
  const [numberFormat,setNumberFormat]=useState("plain");
  const [separate,setSeparate]=useState(false);
  const [removeAfter,setRemoveAfter]=useState(false);
  const [prefix,setPrefix]=useState(cleanStem(file.name)+"-extracted");
  const [files,setFiles]=useState<File[]>([]);

  const undo=useEditing((state)=>state.past.length>0);
  const redo=useEditing((state)=>state.future.length>0);
  const blocked=!!info.restriction;
  const current=chosen[0]??pages[Math.min(pageNumber,pages.length)-1];
  const currentIndex=pages.indexOf(current);
  const numberLabel=(number:number,total:number)=>numberFormat==="page"?`Page ${number}`:numberFormat==="fraction"?`${number} / ${total}`:numberFormat==="of"?`Page ${number} of ${total}`:String(number);

  useEffect(()=>{
    dialog.current?.showModal();
    return ()=>{signal.current?.abort();void importedTask.current?.destroy().catch(()=>{});};
  },[]);

  function report(action:()=>void){
    setError("");
    try{action();}catch(cause){setError(cause instanceof Error?cause.message:"The operation failed.");}
  }
  function update(next:readonly WorkingPage[],duplicate:Readonly<Record<string,string>>={}){
    if(!next.length)throw new Error("Keep at least one page in the working PDF.");
    if(next.length===pages.length&&next.every((page,index)=>page===pages[index]))return;
    applyPagePlan({mainId:working.mainId,pages:next},duplicate);
  }
  function select(index:number,event:React.MouseEvent){
    const item=pages[index];
    if(event.shiftKey&&anchor.current){
      const start=pages.findIndex(({id})=>id===anchor.current);
      if(start>=0){setSelected(pages.slice(Math.min(start,index),Math.max(start,index)+1).map(({id})=>id));return;}
    }
    anchor.current=item.id;
    if(event.ctrlKey||event.metaKey)setSelected(active.has(item.id)?selected.filter((id)=>id!==item.id):[...selected,item.id]);
    else setSelected([item.id]);
  }
  function openPanel(kind:Panel){
    setError("");setPanel(kind===panel?null:kind);setRange("");setScope("selected");setFiles([]);
  }
  function insertion(){
    if(placement==="start")return 0;
    if(placement==="end")return pages.length;
    return currentIndex+(placement==="after"?1:0);
  }
  function insert(items:WorkingPage[]){
    if(blocked)throw new Error(`Insertion is restricted for this PDF because it contains ${info.restriction}.`);
    const index=insertion();
    update([...pages.slice(0,index),...items,...pages.slice(index)]);
    setSelected(items.map(({id})=>id));setPanel(null);
  }
  function duplicate(end:boolean){
    const copies:Record<string,string>={};
    const additions=chosen.map((page)=>{
      const id=crypto.randomUUID();copies[id]=page.id;return {...page,id};
    });
    const next=end?[...pages,...additions]:pages.flatMap((page)=>{
      const index=chosen.findIndex(({id})=>id===page.id);
      return index<0?[page]:[page,additions[index]];
    });
    update(next,copies);setSelected(additions.map(({id})=>id));
  }
  function remove(ids:ReadonlySet<string>){
    if(ids.size>=pages.length)throw new Error("Keep at least one page in the working PDF.");
    if((ids.size>1||removeAfter)&&!window.confirm(`Remove ${ids.size} page(s) from the working document?`))return;
    update(pages.filter(({id})=>!ids.has(id)));setSelected([]);
  }
  function shift(dir:-1|1){
    const next=[...pages];
    const start=dir===-1?1:next.length-2;
    for(let i=start;i>=0&&i<next.length;i-=dir){
      if(active.has(next[i].id)&&!active.has(next[i+dir].id)) [next[i+dir],next[i]]=[next[i],next[i+dir]];
    }
    update(next);
  }
  function scoped(){
    if(scope==="all")return pages;
    if(scope==="current")return [pages[Math.min(pageNumber,pages.length)-1]];
    if(scope==="range")return parseRanges(range,pages.length).flat().map((n)=>pages[n-1]);
    if(!chosen.length)throw new Error("Select one or more pages first.");
    return chosen;
  }
  function applyCrop(reset=false){
    const list=new Set(scoped().map(({id})=>id));
    update(pages.map((page)=>list.has(page.id)?{...page,crop:reset?page.originalCrop:cropMargins(page,margins)}:page));
    setDraftRect(null);setPanel(null);
  }
  function applyNumbers(){
    if(!Number.isSafeInteger(numberStart)||numberStart<0||numberSize<4||numberSize>150||numberMargin<0)throw new Error("Check the numbering fields.");
    const additions:Record<string,Edits[string]>={};
    const list=scoped();
    for(const [ordinal,page] of list.entries()){
      const visible=visibleSize(page);
      const width=visible.width/page.userUnit,height=visible.height/page.userUnit;
      const w=Math.min(180,Math.max(45,width*.35));
      if(width-numberMargin*2<w || height-numberMargin*2<numberSize*1.6)throw new Error("Margins leave too little room for numbering on a selected page.");
      const alignment=numberPosition.split("-")[1] as EditText["align"];
      const a=alignment==="left"?numberMargin:alignment==="right"?width-w-numberMargin:(width-w)/2;
      const down=numberPosition.startsWith("top")?numberMargin:height-numberMargin-numberSize*1.2;
      const item={...newText({...displayPoint(page,a,down),width:w,height:numberSize*1.5,angle:page.rotation}),
        text:numberLabel(numberStart+ordinal,list.length),align:alignment,family:numberFamily,size:numberSize,color:numberColor,opacity:numberOpacity};
      additions[page.id]={index:pages.indexOf(page),rotation:page.rotation,objects:[item]};
    }
    addBatch(additions);setPanel(null);
  }
  async function loadImport(file:File){
    const attempt=++importGeneration.current;
    signal.current?.abort();
    const controller=new AbortController();signal.current=controller;
    setImported(null);setError("");setWorkingOutput(true);setProgress("Inspecting the source PDF…");
    try{
      await validatePdf(file);
      const {source}=await inspectPdf(file,controller.signal);
      if(source.restriction)throw new Error(`Import is restricted because the source contains ${source.restriction}.`);
      const bytes=await file.arrayBuffer();
      controller.signal.throwIfAborted();
      const task=loadDocument(bytes);
      void importedTask.current?.destroy().catch(()=>{});
      importedTask.current=task;
      const pdf=await task.promise;
      controller.signal.throwIfAborted();
      if(attempt!==importGeneration.current)return;
      setImported({pdf,pages:sourcePages(source,crypto.randomUUID(),file)});
      setImportSelection(source.pages.map((_,index)=>index+1));
    }catch(cause){if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:"Unable to import this PDF.");}
    finally{if(attempt===importGeneration.current){setWorkingOutput(false);setProgress("");}}
  }
  async function extract(){
    signal.current?.abort();
    const controller=new AbortController();signal.current=controller;
    setWorkingOutput(true);setError("");setFiles([]);
    try{
      const keep=chosen.map((p)=>pages.indexOf(p)+1);
      if(!keep.length)throw new Error("Select pages to extract.");
      setProgress("Preparing the working PDF…");
      const composed=await buildPdfBlob({operation:"export",file,edits:withPlan(useEditing.getState().current,working)},controller.signal,setProgress);
      const {outputs,errors}=await pickPages(composed,separate?keep.map((number)=>[number]):[keep],prefix,controller.signal,setProgress);
      setFiles(outputs);
      if(errors.length)setError(errors.join(" "));
      if(removeAfter&&!errors.length&&outputs.length)remove(new Set(chosen.map(({id})=>id)));
    }catch(cause){if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:"Extraction failed.");}
    finally{setWorkingOutput(false);setProgress("");}
  }
  const scopeField=<label>Apply to<select value={scope} onChange={(event)=>setScope(event.target.value)}>
    <option value="selected">Selected pages</option><option value="current">Current page</option><option value="all">All pages</option><option value="range">Page range</option>
  </select>{scope==="range"&&<input aria-label="Page range" placeholder="1-3, 5" value={range} onChange={(event)=>setRange(event.target.value)}/>}</label>;
  const placeField=<label>Placement<select value={placement} onChange={(event)=>setPlacement(event.target.value as Placement)}>
    <option value="before">Before selected page</option><option value="after">After selected page</option><option value="start">Beginning</option><option value="end">End</option>
  </select></label>;
  const disabled=previewBusy||workingOutput;
  return <dialog ref={dialog} className="studio-dialog organizer" aria-label="Organize PDF" onCancel={(e)=>{e.preventDefault();close();}}>
    <header className="dialog-heading"><h2>Organize PDF</h2><Button onClick={close}>Back to editor</Button></header>
    <div className="manage-actions">
      <Button onClick={()=>setSelected(pages.map(({id})=>id))}>Select all</Button>
      <Button onClick={()=>setSelected([])}>Deselect all</Button>
      <Button disabled={!undo||workingOutput} onClick={()=>history("undo")}>Undo page or edit</Button>
      <Button disabled={!redo||workingOutput} onClick={()=>history("redo")}>Redo page or edit</Button>
      <Button disabled={!chosen.length||disabled} onClick={()=>shift(-1)}>Move earlier</Button>
      <Button disabled={!chosen.length||disabled} onClick={()=>shift(1)}>Move later</Button>
      <Button disabled={!chosen.length||disabled} onClick={()=>update(movePages(pages,active,0))}>Move to start</Button>
      <Button disabled={!chosen.length||disabled} onClick={()=>update(movePages(pages,active,pages.length))}>Move to end</Button>
      <Button disabled={chosen.length<2||disabled} onClick={()=>{const reversed=[...chosen].reverse();update(pages.map((page)=>active.has(page.id)?reversed.shift()!:page));}}>Reverse selected</Button>
      <Button disabled={!chosen.length||disabled} onClick={()=>update(pages.map((p)=>active.has(p.id)?{...p,rotation:normalizeRotation(p.rotation+90)}:p))}>Rotate clockwise</Button>
      <Button disabled={!chosen.length||disabled} onClick={()=>update(pages.map((p)=>active.has(p.id)?{...p,rotation:normalizeRotation(p.rotation-90)}:p))}>Rotate counterclockwise</Button>
      <Button disabled={!chosen.length||disabled} onClick={()=>update(pages.map((p)=>active.has(p.id)?{...p,rotation:0}:p))}>Reset rotation</Button>
      <Button disabled={!chosen.length||blocked||disabled} onClick={()=>duplicate(false)}>Duplicate after each</Button>
      <Button disabled={!chosen.length||blocked||disabled} onClick={()=>duplicate(true)}>Duplicate at end</Button>
      <Button disabled={!chosen.length||blocked||disabled} onClick={()=>report(()=>remove(active))}>Delete selected</Button>
      <Button disabled={blocked||disabled} onClick={()=>openPanel("blank")}>Insert blank</Button>
      <Button disabled={blocked||disabled} onClick={()=>openPanel("import")}>Import PDF pages</Button>
      <Button disabled={disabled} onClick={()=>openPanel("crop")}>Crop pages</Button>
      <Button disabled={disabled} onClick={()=>openPanel("numbers")}>Page numbers</Button>
      <Button disabled={blocked||disabled||!chosen.length} onClick={()=>openPanel("extract")}>Extract pages</Button>
      <Button disabled={disabled||!chosen.length} onClick={()=>renderSelected(chosen.map((page)=>pages.indexOf(page)+1))}>Convert selected to images</Button>
      <Button disabled={disabled||!chosen.length} onClick={()=>recognizeSelected(chosen.map((page)=>pages.indexOf(page)+1))}>Recognize selected text</Button>
    </div>
    <p className="manage-status" role="status">{progress||(previewBusy?"Updating page preview…":`${chosen.length} selected · ${pages.length} pages`)}</p>
    {blocked&&<p className="manage-status">Page insertion, deletion, duplication and extraction are unavailable for PDFs with {info.restriction}. Reordering, crop and rotation keep the original page references.</p>}
    {error&&<p role="alert" className="edit-error">{error}</p>}
    {panel&&<section className="manage-panel">
      {panel==="blank"&&<>
        <label>Page size<select value={size} onChange={(e)=>setSize(e.target.value as typeof size)}>{Object.keys(presets).map((name)=><option key={name}>{name}</option>)}<option>Custom</option></select></label>
        {size==="Custom"&&<><label>Width pt<input type="number" value={width} onChange={(e)=>setWidth(Number(e.target.value))}/></label>
          <label>Height pt<input type="number" value={height} onChange={(e)=>setHeight(Number(e.target.value))}/></label></>}
        <label><input type="checkbox" checked={landscape} onChange={(e)=>setLandscape(e.target.checked)}/> Landscape</label>{placeField}
        <Button onClick={()=>report(()=>{let [w,h]=size==="Custom"?[width,height]:presets[size];if(landscape!==(w>h))[w,h]=[h,w];insert([blankPage(w,h)]);})}>Add blank page</Button>
      </>}
      {panel==="import"&&<>
        <p>Copies preserve page content and supported annotations. Source outlines, internal destinations and forms cannot safely be imported.</p>
        <label>Source PDF<input type="file" accept=".pdf,application/pdf" onChange={(e)=>{const value=e.target.files?.[0];if(value)void loadImport(value);}}/></label>
        {imported&&<>
          <div className="import-grid">{imported.pages.map((page,index)=><label key={page.id}><PageThumb pdf={imported.pdf} number={index+1} limit={70}/>
            <span><input type="checkbox" checked={importSelection.includes(index+1)} onChange={(e)=>setImportSelection(e.target.checked?[...importSelection,index+1]:importSelection.filter((n)=>n!==index+1))}/> Page {index+1}</span></label>)}</div>
          <label>Import range<input value={range} placeholder="Optional, e.g. 1-3, 5" onChange={(e)=>setRange(e.target.value)}/></label>{placeField}
          <Button onClick={()=>report(()=>{const picked=range.trim()?parseRanges(range,imported.pages.length).flat():[...importSelection].sort((a,b)=>a-b);if(!picked.length)throw new Error("Select source pages.");insert(picked.map((n)=>({...imported.pages[n-1],id:crypto.randomUUID()})));})}>Insert source pages</Button>
        </>}
      </>}
      {panel==="crop"&&<>
        <p>Cropping changes the visible page area. Hidden content may remain recoverable.</p>{scopeField}
        <div className="crop-preview" aria-label="Draw crop area" style={{aspectRatio:`${visibleSize(current).width}/${visibleSize(current).height}`}}
          onPointerDown={(e)=>{const b=e.currentTarget.getBoundingClientRect();cropStart.current={x:(e.clientX-b.left)/b.width,y:(e.clientY-b.top)/b.height};e.currentTarget.setPointerCapture(e.pointerId);}}
          onPointerMove={(e)=>{
            if(!cropStart.current)return;
            const b=e.currentTarget.getBoundingClientRect(), x=Math.max(0,Math.min(1,(e.clientX-b.left)/b.width)), y=Math.max(0,Math.min(1,(e.clientY-b.top)/b.height));
            const a=cropStart.current;
            setDraftRect({left:Math.min(a.x,x),top:Math.min(a.y,y),width:Math.abs(a.x-x),height:Math.abs(a.y-y)});
          }}
          onPointerUp={()=>{cropStart.current=null;if(!draftRect||draftRect.width<.02||draftRect.height<.02)return;const s=visibleSize(current);
            setMargins({left:+(draftRect.left*s.width/current.userUnit).toFixed(2),top:+(draftRect.top*s.height/current.userUnit).toFixed(2),
              right:+((1-draftRect.left-draftRect.width)*s.width/current.userUnit).toFixed(2),bottom:+((1-draftRect.top-draftRect.height)*s.height/current.userUnit).toFixed(2)});}}
          onPointerCancel={()=>{cropStart.current=null;setDraftRect(null);}}>
          <PageThumb pdf={previewBusy?undefined:pdf} number={currentIndex+1} limit={330}/>
          <span style={draftRect?{left:`${100*draftRect.left}%`,top:`${100*draftRect.top}%`,width:`${100*draftRect.width}%`,height:`${100*draftRect.height}%`}:{
            left:`${100*margins.left*current.userUnit/visibleSize(current).width}%`,right:`${100*margins.right*current.userUnit/visibleSize(current).width}%`,
            top:`${100*margins.top*current.userUnit/visibleSize(current).height}%`,bottom:`${100*margins.bottom*current.userUnit/visibleSize(current).height}%`}}/>
        </div>
        {(["left","top","right","bottom"] as const).map((side)=><label key={side}>{side[0].toUpperCase()+side.slice(1)} margin<input type="number" step=".01" min="0" value={margins[side]} onChange={(e)=>{setDraftRect(null);setMargins({...margins,[side]:Number(e.target.value)});}}/></label>)}
        <Button onClick={()=>report(()=>applyCrop())}>Apply crop</Button><Button onClick={()=>report(()=>applyCrop(true))}>Reset crop</Button>
      </>}
      {panel==="numbers"&&<>
        <p>Numbers stay fixed on the page after rearranging.</p>{scopeField}
        <label>Number position<select value={numberPosition} onChange={(e)=>setNumberPosition(e.target.value)}>
          {["top","bottom"].flatMap((vertical)=>["left","center","right"].map((side)=><option key={vertical+side} value={vertical+"-"+side}>{vertical} {side}</option>))}
        </select></label>
        <label>Number format<select value={numberFormat} onChange={(e)=>setNumberFormat(e.target.value)}><option value="plain">1</option><option value="page">Page 1</option><option value="fraction">1 / 10</option><option value="of">Page 1 of 10</option></select></label>
        <label>Start number<input type="number" value={numberStart} onChange={(e)=>setNumberStart(Number(e.target.value))}/></label>
        <label>Number font<select value={numberFamily} onChange={(e)=>setNumberFamily(e.target.value as typeof numberFamily)}><option>Sans</option><option>Serif</option><option>Mono</option></select></label>
        <label>Number size<input type="number" value={numberSize} onChange={(e)=>setNumberSize(Number(e.target.value))}/></label>
        <label>Number color<input type="color" value={numberColor} onChange={(e)=>setNumberColor(e.target.value)}/></label>
        <label>Number opacity<input type="range" min=".05" max="1" step=".05" value={numberOpacity} onChange={(e)=>setNumberOpacity(Number(e.target.value))}/></label>
        <label>Number margin<input type="number" value={numberMargin} onChange={(e)=>setNumberMargin(Number(e.target.value))}/></label>
        <output aria-label="Number preview" style={{color:numberColor,opacity:numberOpacity}}>{numberLabel(numberStart,scope==="all"?pages.length:Math.max(1,chosen.length))}</output>
        <Button onClick={()=>report(applyNumbers)}>Apply numbers</Button>
      </>}
      {panel==="extract"&&<>
        <label>Output name<input value={prefix} onChange={(e)=>setPrefix(e.target.value)}/></label>
        <label><input type="checkbox" checked={separate} onChange={(e)=>setSeparate(e.target.checked)}/> Separate PDF per page</label>
        <label><input type="checkbox" checked={removeAfter} onChange={(e)=>setRemoveAfter(e.target.checked)}/> Remove extracted pages after export</label>
        <Button disabled={workingOutput||!chosen.length} onClick={()=>void extract()}>Prepare extraction</Button>
        {files.map((result)=><div className="manage-actions" key={result.name}><Button onClick={()=>downloadOriginal(result)}>{result.name}</Button>
          {files.length===1&&<Button onClick={()=>{close();open(result);}}>Open extracted PDF</Button>}</div>)}
        {files.length>1&&<Button onClick={()=>void zipFiles(files,prefix,new AbortController().signal).then(downloadOriginal).catch((cause)=>setError(String(cause)))}>Download extraction ZIP</Button>}
      </>}
      {workingOutput&&<Button onClick={()=>signal.current?.abort()}>Cancel processing</Button>}
    </section>}
    <div className="page-grid">
      {pages.map((page,index)=>{
        const size=visibleSize(page);
        return <button key={page.id} type="button" className="page-tile" draggable={!disabled} aria-label={`Select page ${index+1}`} aria-pressed={active.has(page.id)}
          onClick={(e)=>select(index,e)} onDoubleClick={()=>{go(index+1);close();}}
          onDragStart={(e)=>{drag.current=page.id;e.dataTransfer.setData("text/plain",page.id);e.dataTransfer.effectAllowed="move";}}
          onDragOver={(e)=>{if(drag.current)e.preventDefault();}} onDragEnd={()=>{drag.current=null;}}
          onDrop={(e)=>{e.preventDefault();e.stopPropagation();const id=drag.current;drag.current=null;if(!id||disabled)return;
            const box=e.currentTarget.getBoundingClientRect();update(movePages(pages,active.has(id)?active:new Set([id]),index+(e.clientX>box.x+box.width/2?1:0)));}}>
          <span className="page-tile-image"><PageThumb pdf={previewBusy?undefined:pdf} number={index+1}/></span>
          <strong>Page {index+1}</strong><small>{Math.round(size.width)} × {Math.round(size.height)} pt · {size.width>size.height?"Landscape":"Portrait"}</small>
        </button>;
      })}
    </div>
  </dialog>;
}

