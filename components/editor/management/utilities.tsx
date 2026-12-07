import { useEffect,useRef,useState } from "react";
import type { PDFDocumentLoadingTask,PDFDocumentProxy } from "pdfjs-dist";
import { Button } from "@/components/ui/button";
import { buildPdfBlob,inspectPdf } from "@/lib/editing/export-client";
import { loadDocument } from "@/lib/pdf/engine";
import { downloadOriginal,fileSize,validatePdf } from "@/lib/pdf/files";
import { conversionImage,renderImage,withPdf,type ImageFormat } from "@/lib/management/raster";
import { asPDF,cleanStem,pickPages,validateResult,withPlan,zipFiles } from "@/lib/management/client";
import { parseRanges,presets,sourcePages,visibleSize,type SourceInfo } from "@/lib/management/pages";
import { utilityTitles,type UtilityInput,type UtilityKind } from "@/lib/management/utility-types";
import type { ImageSource,ImageSettings } from "@/lib/management/image-pdf";
import { PageThumb } from "./page-thumb";

interface Item { id:string; file:File; source?:SourceInfo; chosen?:number[]; pdf?:PDFDocumentProxy; image?:ImageSource; url?:string }
interface Savings { name:string; before:number;after:number }

export default function Utilities({kind,input,close,open}:{kind:UtilityKind;input?:UtilityInput;close:()=>void;open:(file:File)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const runner=useRef<AbortController|null>(null);
  const intake=useRef<AbortController|null>(null);
  const skipped=useRef<string[]>([]);
  const draggingItem=useRef<string|null>(null);
  const resources=useRef(new Map<string,()=>void>());
  const [items,setItems]=useState<Item[]>([]);
  const [useCurrent,setUseCurrent]=useState(!!input);
  const [busy,setBusy]=useState(false);
  const [reading,setReading]=useState(false);
  const [progress,setProgress]=useState("");
  const [errors,setErrors]=useState<string[]>([]);
  const [outputs,setOutputs]=useState<File[]>([]);
  const [savings,setSavings]=useState<Savings[]>([]);
  const [prefix,setPrefix]=useState(input?cleanStem(input.name)+(kind==="compress"?"-compressed":"-pages"):kind==="merge"?"merged":"PDF-Studio");
  const [range,setRange]=useState("");
  const [splitMode,setSplitMode]=useState("single");
  const [groupSize,setGroupSize]=useState(2);
  const [imScope,setImScope]=useState(input?.selected?.length?"selected":input?"current":"all");
  const [format,setFormat]=useState<ImageFormat>("png");
  const [dpi,setDpi]=useState(150);
  const [quality,setQuality]=useState(.85);
  const [sheet,setSheet]=useState<keyof typeof presets|"Original"|"Custom">("Original");
  const [orientation,setOrientation]=useState<ImageSettings["orientation"]>("auto");
  const [width,setWidth]=useState(595);
  const [height,setHeight]=useState(842);
  const [margin,setMargin]=useState(0);
  const [fit,setFit]=useState<ImageSettings["fit"]>("fit");
  const [background,setBackground]=useState("#ffffff");
  const [transparent,setTransparent]=useState(true);
  const [separate,setSeparate]=useState(false);
  const [compression,setCompression]=useState("structure");
  const [profile,setProfile]=useState("balanced");
  const [rasterConsent,setRasterConsent]=useState(false);
  const [expanded,setExpanded]=useState<string|null>(null);
  const isImage=kind==="image-pdf";

  useEffect(()=>{
    const all=resources.current;
    dialog.current?.showModal();
    return ()=>{runner.current?.abort();intake.current?.abort();for(const release of all.values())release();all.clear();};
  },[]);
  async function choose(files:File[]){
    if(!files.length||busy||intake.current)return;
    const controller=new AbortController();intake.current=controller;
    setReading(true);setErrors([...skipped.current]);setOutputs([]);setUseCurrent(false);
    try{
      for(const file of files){
        const id=crypto.randomUUID();
        let pending:PDFDocumentLoadingTask|undefined;
        try{
          controller.signal.throwIfAborted();
          setProgress(`Reading ${file.name}…`);
          if(isImage){
            const image=await conversionImage(file);
            controller.signal.throwIfAborted();
            const url=URL.createObjectURL(image.image);
            resources.current.set(id,()=>URL.revokeObjectURL(url));
            setItems((old)=>[...old,{id,file,image,url}]);
          }else{
            await validatePdf(file);
            const {source}=await inspectPdf(file,controller.signal);
            if(!source.pages.length)throw new Error("This PDF contains no pages.");
            if(kind==="merge"&&source.restriction)throw new Error(`Merge is restricted for ${source.restriction}.`);
            let pdf:PDFDocumentProxy|undefined;
            if(kind==="merge"||kind==="pdf-image"){
              const bytes=await file.arrayBuffer();controller.signal.throwIfAborted();
              const task=loadDocument(bytes);pending=task;
              pdf=await task.promise;controller.signal.throwIfAborted();
              resources.current.set(id,()=>{void task.destroy().catch(()=>{});});pending=undefined;
            }
            setItems((old)=>[...old,{id,file,source,pdf,chosen:source.pages.map((_,index)=>index+1)}]);
          }
        }catch(cause){
          if(pending)void pending.destroy().catch(()=>{});
          if(!controller.signal.aborted){
            skipped.current.push(`${file.name}: ${cause instanceof Error?cause.message:"cannot read this file"}`);
            setErrors([...skipped.current]);
          }
        }
      }
    }finally{
      intake.current=null;
      if(!controller.signal.aborted){setReading(false);setProgress("");}
    }
  }
  function move(index:number,by:number){
    const to=index+by;
    if(to<0||to>=items.length)return;
    const copy=[...items];
    [copy[index],copy[to]]=[copy[to],copy[index]];
    setItems(copy);
  }
  function discard(id:string){
    resources.current.get(id)?.();resources.current.delete(id);setItems(items.filter((item)=>item.id!==id));
  }
  function report(message:string){setProgress(message);}
  function issue(label:string,cause:unknown){setErrors((old)=>[...old,`${label}: ${cause instanceof Error?cause.message:"processing failed"}`]);}
  function workingNames(){
    return useCurrent&&input?[input.name]:items.map(({file})=>file.name);
  }
  const available=workingNames().length>0;
  const primary=useCurrent&&input?input.pages:items[0]?.source?.pages.length??0;
  const firstGeometry=useCurrent&&input?input.geometry?.[(input.selected?.[0]??input.current)-1]:items[0]?.source?.pages[0];
  const firstSize=firstGeometry?visibleSize(firstGeometry):undefined;
  let previewCount=0;
  if(kind==="split"&&primary){
    try{previewCount=splitMode==="single"?primary:splitMode==="size"?Math.ceil(primary/Math.max(1,groupSize)):splitMode==="ranges"?parseRanges(range,primary).length:1;}catch{}
  }
  function scoped(count:number,selected?:number[]){
    if(imScope==="selected"){
      if(!selected?.length)throw new Error("Select at least one page for conversion.");
      return [...selected].sort((a,b)=>a-b);
    }
    return imScope==="current"?[Math.min(input?.current??1,count)]:imScope==="range"?parseRanges(range,count).flat():Array.from({length:count},(_,i)=>i+1);
  }
  async function run(){
    if(runner.current||intake.current||!available)return;
    const controller=new AbortController();runner.current=controller;
    const {signal}=controller;
    setErrorOutputs();
    setBusy(true);report("Preparing local output…");
    const result:File[]=[];
    try{
      if(kind==="merge"){
        const sources=items.filter((item)=>item.chosen?.length);
        const first=sources[0];
        if(!first)throw new Error("Select pages from one or more source PDFs.");
        const pages=sources.flatMap((item,index)=>sourcePages(item.source!,item.id,index?item.file:undefined).filter((_,i)=>item.chosen!.includes(i+1)));
        const pdf=await buildPdfBlob({operation:"export",file:first.file,edits:withPlan({}, {mainId:first.id,pages})},signal,report);
        await validateResult(pdf,pages.length,signal);result.push(asPDF(pdf,prefix));
      }else if(isImage){
        const selected=items.filter((item)=>item.image);
        const groups=separate?selected.map((item)=>[item]):[selected];
        const settings:ImageSettings={size:sheet==="Original"?null:sheet==="Custom"?[width,height]:[...presets[sheet]],orientation,margin,fit,background:transparent?null:background};
        for(const [index,group] of groups.entries()){
          try{
            const pdf=await buildPdfBlob({operation:"images",images:group.map((item)=>item.image!),settings},signal,report);
            await validateResult(pdf,group.length,signal);
            result.push(asPDF(pdf,separate?`${cleanStem(prefix)}-${index+1}-${cleanStem(group[0].file.name)}`:prefix));
          }catch(cause){signal.throwIfAborted();issue(separate?group[0].file.name:"Image conversion",cause);}
        }
      }else{
        const sources=useCurrent&&input?[{name:input.name,selected:input.selected,load:()=>input.document(signal,report)}]:
          items.map(({file,chosen})=>({name:file.name,selected:chosen,load:()=>Promise.resolve(file)}));
        for(const [index,source] of sources.entries()){
          signal.throwIfAborted();
          report(`Processing ${index+1} of ${sources.length} · ${source.name}`);
          const stem=sources.length===1?cleanStem(prefix):`${cleanStem(prefix)}-${index+1}-${cleanStem(source.name)}`;
          try{
            const blob=await source.load();
            const {source:meta,signed}=await inspectPdf(blob,signal);
            const n=meta.pages.length;
            if(kind==="split"){
              const rangeGroups=splitMode==="single"?Array.from({length:n},(_,i)=>[i+1]):splitMode==="ranges"?parseRanges(range,n):
                splitMode==="extract"?[parseRanges(range,n).flat()]:groupsBySize(n,groupSize);
              const converted=await pickPages(blob,rangeGroups,stem,signal,report);
              result.push(...converted.outputs);for(const error of converted.errors)issue(source.name,error);
            }else if(kind==="pdf-image"){
              await withPdf(blob,signal,async(pdf)=>{
                for(const number of scoped(n,source.selected)){
                  try{
                    report(`Rendering ${source.name} · page ${number} of ${n}`);
                    const {image}=await renderImage(pdf,number,dpi,format,quality,signal);
                    result.push(new File([image],`${stem}-page-${number}.${format==="jpeg"?"jpg":format}`,{type:image.type}));
                  }catch(cause){signal.throwIfAborted();issue(`${source.name}, page ${number}`,cause);}
                }
              });
            }else{
              if(signed)throw new Error("Compression would invalidate digital signatures.");
              let compressed:Blob;
              if(compression==="structure") compressed=await buildPdfBlob({operation:"optimize",file:blob},signal,report);
              else{
                if(!rasterConsent)throw new Error("Confirm the effects of raster compression first.");
                const resolution=profile==="high"?170:profile==="maximum"?85:profile==="custom"?dpi:120;
                const level=profile==="high"?.87:profile==="maximum"?.43:profile==="custom"?quality:.66;
                const frames=await withPdf(blob,signal,async(pdf)=>{
                  const batch:ImageSource[]=[];
                  for(let number=1;number<=n;number++){
                    report(`Rasterizing page ${number} of ${n}…`);
                    const frame=await renderImage(pdf,number,resolution,"jpeg",level,signal);
                    batch.push({...frame,format:"jpg",width:frame.pageWidth,height:frame.pageHeight});
                  }
                  return batch;
                });
                compressed=await buildPdfBlob({operation:"images",images:frames,settings:{size:null,orientation:"auto",margin:0,fit:"fit",background:"#ffffff"}},signal,report);
              }
              await validateResult(compressed,n,signal);
              setSavings((old)=>[...old,{name:source.name,before:blob.size,after:compressed.size}]);
              result.push(asPDF(compressed.size<blob.size?compressed:blob,compressed.size<blob.size?stem:cleanStem(source.name)+"-original"));
            }
          }catch(cause){signal.throwIfAborted();issue(source.name,cause);}
        }
      }
    }catch(cause){if(!signal.aborted)issue(utilityTitles[kind],cause);}
    finally{setOutputs(result);setBusy(false);report(signal.aborted?"Cancelled. Any completed files are available below.":"");runner.current=null;}
  }
  function setErrorOutputs(){setOutputs([]);setSavings([]);setErrors([...skipped.current]);}
  async function downloadZip(){
    if(runner.current)return;
    const controller=new AbortController();runner.current=controller;
    setBusy(true);setProgress("Packaging ZIP…");
    try{downloadOriginal(await zipFiles(outputs,prefix,controller.signal));}
    catch(cause){if(!controller.signal.aborted)issue("ZIP",cause);}
    finally{setBusy(false);setProgress("");runner.current=null;}
  }
  return <dialog ref={dialog} className="studio-dialog organizer utility" aria-label={utilityTitles[kind]}
    onCancel={(event)=>{event.preventDefault();close();}}
    onDragOver={(event)=>{if(event.dataTransfer.types.includes("Files"))event.preventDefault();}}
    onDrop={(event)=>{if(!event.dataTransfer.files.length)return;event.preventDefault();event.stopPropagation();void choose(Array.from(event.dataTransfer.files));}}>
    <header className="dialog-heading"><h2>{utilityTitles[kind]}</h2><Button onClick={close}>Close tool</Button></header>
    {input&&<label className="manage-check"><input type="checkbox" checked={useCurrent} onChange={(event)=>setUseCurrent(event.target.checked)}/> Use working document · {input.name} ({input.pages} pages)</label>}
    <label className="manage-drop">Drop files here or browse<input type="file" multiple accept={isImage?"image/png,image/jpeg,image/webp":".pdf,application/pdf"}
      disabled={reading||busy} onChange={(event)=>{void choose(Array.from(event.target.files??[]));event.target.value="";}}/></label>
    {!useCurrent&&items.length>0&&<ol className="utility-inputs">{items.map((item,index)=><li key={item.id} draggable={!busy} onDragStart={(event)=>{draggingItem.current=item.id;event.dataTransfer.setData("text/plain",item.id);}}
      onDragOver={(event)=>{if(draggingItem.current)event.preventDefault();}} onDragEnd={()=>{draggingItem.current=null;}}
      onDrop={(event)=>{const id=draggingItem.current;draggingItem.current=null;if(!id)return;event.preventDefault();event.stopPropagation();const start=items.findIndex((entry)=>entry.id===id);if(start>=0)move(start,index-start);}}>
      {item.url&&<LocalImage url={item.url} name={item.file.name}/>}
      <div><strong>{item.file.name}</strong><br/><small>{fileSize(item.file.size)}{item.source?` · ${item.source.pages.length} pages`:""}</small></div>
      <div className="manage-actions"><Button disabled={busy||index===0} onClick={()=>move(index,-1)} aria-label={`Move ${item.file.name} earlier`}>Earlier</Button>
        <Button disabled={busy||index===items.length-1} onClick={()=>move(index,1)} aria-label={`Move ${item.file.name} later`}>Later</Button><Button disabled={busy} onClick={()=>discard(item.id)}>Remove</Button>
        {(kind==="merge"||kind==="pdf-image")&&<Button onClick={()=>{setExpanded(expanded===item.id?null:item.id);if(kind==="pdf-image")setImScope("selected");}}>Choose pages ({item.chosen?.length})</Button>}</div>
      {expanded===item.id&&item.pdf&&<div className="import-grid">{item.source?.pages.map((p,i)=><label key={p.reference}><PageThumb pdf={item.pdf} number={i+1} limit={75}/>
        <span><input type="checkbox" checked={item.chosen?.includes(i+1)} onChange={(event)=>{
          const checked=event.target.checked;setItems((old)=>old.map((entry)=>entry.id===item.id?{...entry,chosen:checked?[...(entry.chosen??[]),i+1]:(entry.chosen??[]).filter((v)=>v!==i+1)}:entry));
        }}/> Page {i+1}</span></label>)}</div>}
    </li>)}</ol>}
    {kind==="merge"&&<p>Merge order follows the list above. Interactive forms, document navigation structures and unsupported annotations are rejected to avoid losing data.</p>}
    <div className="manage-panel">
      <label>Output name<input value={prefix} onChange={(event)=>setPrefix(event.target.value)}/></label>
      {kind==="split"&&<>
        <label>Split mode<select value={splitMode} onChange={(event)=>setSplitMode(event.target.value)}>
          <option value="single">Every page into its own PDF</option><option value="ranges">One PDF per range</option><option value="size">Fixed-size page groups</option><option value="extract">Extract ranges into one PDF</option>
        </select></label>
        {splitMode==="size"&&<label>Pages per file<input type="number" min="1" value={groupSize} onChange={(event)=>setGroupSize(Number(event.target.value))}/></label>}
        {(splitMode==="ranges"||splitMode==="extract")&&<label>Page ranges<input placeholder="1-3, 5, 8-12" value={range} onChange={(event)=>setRange(event.target.value)}/></label>}
        {!!previewCount&&<output>{previewCount} output PDF{previewCount===1?"":"s"} from the first document</output>}
      </>}
      {isImage&&<>
        <label>Page size<select value={sheet} onChange={(event)=>setSheet(event.target.value as typeof sheet)}><option>Original</option>{Object.keys(presets).map((key)=><option key={key}>{key}</option>)}<option>Custom</option></select></label>
        {sheet==="Custom"&&<><label>Width pt<input type="number" value={width} onChange={(e)=>setWidth(Number(e.target.value))}/></label>
          <label>Height pt<input type="number" value={height} onChange={(e)=>setHeight(Number(e.target.value))}/></label></>}
        <label>Orientation<select value={orientation} onChange={(event)=>setOrientation(event.target.value as typeof orientation)}><option value="auto">Automatic</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
        <label>Margin pt<input type="number" min="0" value={margin} onChange={(event)=>setMargin(Number(event.target.value))}/></label>
        <label>Image placement<select value={fit} onChange={(event)=>setFit(event.target.value as typeof fit)}><option value="fit">Fit image</option><option value="fill">Fill page</option></select></label>
        <label><input type="checkbox" checked={transparent} onChange={(event)=>setTransparent(event.target.checked)}/> Transparent background</label>
        {!transparent&&<label>Background color<input type="color" value={background} onChange={(event)=>setBackground(event.target.value)}/></label>}
        <label><input type="checkbox" checked={separate} onChange={(event)=>setSeparate(event.target.checked)}/> Separate PDFs</label>
      </>}
      {kind==="pdf-image"&&<>
        <label>Image format<select value={format} onChange={(event)=>setFormat(event.target.value as ImageFormat)}><option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option></select></label>
        <label>Pages<select value={imScope} onChange={(event)=>setImScope(event.target.value)}><option value="all">All pages</option><option value="current">Current or first page</option><option value="selected">Selected pages</option><option value="range">Page range</option></select></label>
        {imScope==="range"&&<label>Page ranges<input placeholder="1-3, 5" value={range} onChange={(event)=>setRange(event.target.value)}/></label>}
      </>}
      {kind==="compress"&&<>
        <label>Method<select value={compression} onChange={(event)=>setCompression(event.target.value)}>
          <option value="structure">Structure-preserving optimization</option><option value="raster">Rasterized compression</option>
        </select></label>
        {compression==="structure"?<p>Uses compressed PDF object streams and retains the original image data. Some PDFs will be the same size or larger.</p>:<>
          <label>Quality preset<select value={profile} onChange={(event)=>setProfile(event.target.value)}><option value="high">High quality</option><option value="balanced">Balanced</option><option value="maximum">Maximum compression</option><option value="custom">Custom</option></select></label>
          <label><input type="checkbox" checked={rasterConsent} onChange={(event)=>setRasterConsent(event.target.checked)}/> I understand raster output can lose selectable text, vectors, forms, annotation interactivity and accessibility.</label>
        </>}
      </>}
      {(kind==="pdf-image"||kind==="compress"&&compression==="raster"&&profile==="custom")&&<>
        <label>DPI<input type="number" min="36" max="1200" list="studio-resolution" value={dpi} onChange={(e)=>setDpi(Number(e.target.value))}/></label>
        <datalist id="studio-resolution"><option value="72"/><option value="150"/><option value="300"/></datalist>
        {(format!=="png"||kind==="compress")&&<label>Image quality<input type="range" min=".1" max="1" step=".01" value={quality} onChange={(e)=>setQuality(Number(e.target.value))}/></label>}
        {firstSize&&<output>First page at {dpi} DPI: {Math.ceil(firstSize.width*dpi/72)} × {Math.ceil(firstSize.height*dpi/72)} px</output>}
      </>}
      <Button variant="primary" disabled={busy||reading||!available||kind==="compress"&&compression==="raster"&&!rasterConsent} onClick={()=>void run()}>
        {kind==="merge"?"Create merged PDF":kind==="split"?"Split PDF":kind==="compress"?"Compress PDF":"Convert"}
      </Button>
      {busy&&<Button onClick={()=>runner.current?.abort()}>Cancel processing</Button>}
    </div>
    {progress&&<p role="status">{progress}</p>}
    {errors.length>0&&<ul className="utility-errors" aria-label="File errors">{errors.map((error,index)=><li key={index}>{error}</li>)}</ul>}
    {savings.length>0&&<div>{savings.map(({name,before,after},index)=><p key={index}>
      {name} · {fileSize(before)} → {fileSize(after)} ({((before-after)/before*100).toFixed(1)}% reduction).
      {after>=before?" Compression was ineffective. Download the original instead.":` Saved ${fileSize(before-after)}.`}
    </p>)}</div>}
    {outputs.length>0&&<div className="utility-results">
      {outputs.map((result,index)=><ResultRow key={result.name+index} file={result} open={()=>{close();open(result);}}/>)}
      {outputs.length>1&&<Button variant="primary" disabled={busy} onClick={()=>void downloadZip()}>Download ZIP</Button>}
    </div>}
  </dialog>;
}

function groupsBySize(total:number,size:number){
  if(!Number.isSafeInteger(size)||size<1)throw new Error("Pages per file must be a positive whole number.");
  return Array.from({length:Math.ceil(total/size)},(_,i)=>Array.from({length:Math.min(size,total-i*size)},(_,j)=>i*size+j+1));
}

function LocalImage({url,name}:{url:string;name:string}){
  /* eslint-disable-next-line @next/next/no-img-element -- private blob without server optimization */
  return <img className="utility-thumb" src={url} alt={name}/>;
}
function ResultRow({file,open}:{file:File;open:()=>void}){
  const [url,setUrl]=useState("");
  const image=file.type.startsWith("image/");
  useEffect(()=>{
    if(!image)return;
    const objectUrl=URL.createObjectURL(file);
    let active=true;
    queueMicrotask(()=>{if(active)setUrl(objectUrl);});
    return ()=>{active=false;URL.revokeObjectURL(objectUrl);};
  },[file,image]);
  return <div className="manage-actions">
    {image&&url&&<LocalImage url={url} name={file.name}/>}<span>{file.name} · {fileSize(file.size)}</span>
    <Button onClick={()=>downloadOriginal(file)} aria-label={`Download ${file.name}`}>Download</Button>
    {!image&&<Button onClick={open}>Open in editor</Button>}
  </div>;
}

