import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "../toolbar";
import { X } from "lucide-react";
import { newText, type EditObject, type Frame, type Point, type SignatureObject, type WatermarkObject } from "@/lib/editing/model";
import { strokePath } from "@/lib/editing/markup";
import { prepareImage } from "@/lib/editing/images";
import { flushDraft, formKey, setFormValue, useEditing } from "@/stores/editing";
import type { FormField } from "@/lib/editing/forms";
import { ObjectArt } from "./object-art";

type Image = Awaited<ReturnType<typeof prepareImage>>;
const base: Frame = {x:0,y:0,angle:0,width:190,height:52};

export function pageRange(value: string, total: number) {
  const result = new Set<number>();
  for (const item of value.split(",")) {
    const match = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(item.trim());
    if (!match) throw new Error("Enter a range such as 1-3, 6.");
    const first=Number(match[1]), last=Number(match[2] ?? match[1]);
    if (first<1 || last<first || last>total) throw new Error(`Choose pages from 1 to ${total}.`);
    for(let index=first;index<=last;index++) result.add(index);
  }
  return [...result].sort((a,b)=>a-b);
}

export function AdvancedDialog({ kind, total, current, close, signature, watermark }: {
  kind: "signature" | "watermark"; total:number; current:number; close:()=>void;
  signature:(object:SignatureObject)=>void;
  watermark:(object:WatermarkObject,pages:number[],position:string)=>Promise<void>;
}) {
  const ref=useRef<HTMLDialogElement>(null);
  const [mode,setMode]=useState<"text"|"ink"|"image">(kind==="signature"?"ink":"text");
  const [text,setText]=useState("");
  const [color,setColor]=useState("#182e4a");
  const [font,setFont]=useState<"Script"|"Sans"|"Serif"|"Mono">(kind==="signature"?"Script":"Sans");
  const [opacity,setOpacity]=useState(kind==="signature"?1:.25);
  const [angle,setAngle]=useState(-35);
  const [size,setSize]=useState(30);
  const [scope,setScope]=useState("current");
  const [range,setRange]=useState("");
  const [position,setPosition]=useState("center");
  const [strokes,setStrokes]=useState<Point[][]>([]);
  const path=useRef<Point[]|null>(null);
  const [inkDraft,setInkDraft]=useState<Point[]>([]);
  const [image,setImage]=useState<Image|null>(null);
  const [error,setError]=useState("");
  const [working,setWorking]=useState(false);
  useEffect(()=>{ref.current?.showModal();},[]);
  const common={...base,id:"preview",opacity};
  let draft: SignatureObject|WatermarkObject|null=null;
  if (mode==="ink" && strokes.length) draft={...common,kind:"signature",medium:"ink",color,fill:null,thickness:2,points:[],regions:[],strokes};
  if (mode==="text" && text.trim()) draft={...newText(common),...common,kind,medium:"text",text,family:font,color,size,
    width:kind==="signature"?190:Math.max(180,Math.min(390,text.length*size*.56)),height:Math.max(43,size*1.5),align:"center",bold:false,italic:false};
  if (mode==="image" && image) {
    const ratio=image.width/image.height;
    const width=Math.min(190,110*ratio);
    draft={...common,kind,medium:"image",image:image.image,format:image.format,width,height:width/ratio,aspect:ratio,locked:true};
  }
  function point(event:React.PointerEvent<SVGSVGElement>) {
    const box=event.currentTarget.getBoundingClientRect();
    return { x:Math.max(0,Math.min(1,(event.clientX-box.left)/box.width)), y:Math.max(0,Math.min(1,(event.clientY-box.top)/box.height)) };
  }
  return <dialog ref={ref} className="studio-dialog advanced-dialog" aria-label={kind==="signature"?"Visual signature":"Watermark"}
    onCancel={(event)=>{event.preventDefault();if(!working)close();}}>
    <form onSubmit={async(event)=>{
      event.preventDefault();
      if (!draft || working) return;
      if (kind==="signature" && draft.kind==="signature") {signature(draft);close();return;}
      if (draft.kind!=="watermark") return;
      setWorking(true);setError("");
      try { await watermark({...draft,angle},scope==="all"?Array.from({length:total},(_,i)=>i+1):scope==="range"?pageRange(range,total):[current],position); close(); }
      catch (cause) { setError(cause instanceof Error?cause.message:"Could not apply the watermark."); }
      finally {setWorking(false);}
    }}>
      <h2>{kind==="signature"?"Visual signature":"Add watermark"}</h2>
      {kind==="signature" && <p>Place a visual signature on the page. This does not apply a cryptographic signature.</p>}
      <label>Source<select value={mode} onChange={(event)=>setMode(event.target.value as typeof mode)}>
        {kind==="signature"&&<option value="ink">Draw</option>}<option value="text">Type</option><option value="image">Upload image</option>
      </select></label>
      {mode==="text"&&<>
        <label>{kind==="signature"?"Name":"Watermark text"}<input value={text} onChange={(event)=>setText(event.target.value)}/></label>
        <label>Typeface<select value={font} onChange={(event)=>setFont(event.target.value as typeof font)}>
          {kind==="signature"&&<option value="Script">Great Vibes</option>}<option value="Sans">Liberation Sans</option><option value="Serif">Liberation Serif</option><option value="Mono">Liberation Mono</option>
        </select></label>
      </>}
      {mode==="image"&&<label>Local image<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event)=>{
        const file=event.currentTarget.files?.[0];if(!file)return;
        setImage(null);setError("");void prepareImage(file).then(setImage).catch((cause)=>setError(cause instanceof Error?cause.message:"Invalid image."));
      }}/></label>}
      {mode!=="image"&&<label>Ink color<input type="color" value={color} onChange={(event)=>setColor(event.target.value)}/></label>}
      {mode==="ink"&&<>
        <svg className="signature-pad" viewBox="0 0 300 108" preserveAspectRatio="none" aria-label="Signature drawing pad"
          onPointerDown={(event)=>{event.preventDefault();path.current=[point(event)];event.currentTarget.setPointerCapture(event.pointerId);setInkDraft(path.current);}}
          onPointerMove={(event)=>{if(!path.current)return;const next=point(event), last=path.current.at(-1)!;if(Math.hypot(next.x-last.x,next.y-last.y)<.003)return;path.current.push(next);setInkDraft([...path.current]);}}
          onPointerUp={()=>{if(path.current)setStrokes([...strokes,[...path.current]]);path.current=null;setInkDraft([]);}}
          onPointerCancel={()=>{path.current=null;setInkDraft([]);}}>
          {[...strokes,inkDraft].map((stroke,index)=><path key={index} d={strokePath(stroke.map(({x,y})=>({x:x*300,y:y*108})))} stroke={color} strokeWidth={2.5} strokeLinecap="round" fill="none"/>)}
        </svg>
        <Button onClick={()=>{setStrokes([]);setInkDraft([]);}}>Clear drawing</Button>
      </>}
      {kind==="watermark"&&<div className="property-grid">
        <label>Pages<select value={scope} onChange={(event)=>setScope(event.target.value)}><option value="current">Current page</option><option value="all">All pages</option><option value="range">Page range</option></select></label>
        {scope==="range"&&<label>Page range<input value={range} onChange={(event)=>setRange(event.target.value)} placeholder="1-3, 5"/></label>}
        <label>Position<select value={position} onChange={(event)=>setPosition(event.target.value)}><option value="center">Center</option><option value="top">Top center</option><option value="bottom">Bottom center</option></select></label>
        {mode==="text"&&<label>Font size<input type="number" min={4} max={100} value={size} onChange={(event)=>setSize(Number(event.target.value))}/></label>}
        <label>Rotation °<input type="number" min={-180} max={180} value={angle} onChange={(event)=>setAngle(Number(event.target.value))}/></label>
        <label>Opacity<input type="range" min={.05} max={1} step={.05} value={opacity} onChange={(event)=>setOpacity(Number(event.target.value))}/></label>
      </div>}
      {draft&&mode!=="ink"&&<svg className="advanced-preview" viewBox={`0 0 ${Math.max(220,draft.width+30)} 170`} aria-label="Appearance preview">
        <g transform={`translate(15 ${(170-draft.height)/2}) rotate(${kind==="watermark"?-angle:0} ${draft.width/2} ${draft.height/2})`}><ObjectArt object={draft}/></g>
      </svg>}
      {error&&<p role="alert">{error}</p>}
      <div className="dialog-actions"><Button onClick={close} disabled={working}>Cancel</Button><Button variant="primary" disabled={!draft||working} type="submit">{kind==="signature"?"Place signature":"Apply watermark"}</Button></div>
    </form>
  </dialog>;
}

export function FormInput({field,inline=false,radioValue}: {field:FormField;inline?:boolean;radioValue?:string}) {
  const edit=useEditing((state)=>state.current[formKey]?.objects.find((object)=>object.kind==="form"&&object.name===field.name));
  const locked=useEditing((state)=>state.locked);
  const value=edit?.kind==="form"?edit.value:field.value;
  const disabled=!!locked||field.readonly;
  const label=inline?`On-page field: ${field.name}`:field.name;
  function update(next:Extract<EditObject,{kind:"form"}>["value"]) {
    if(JSON.stringify(next)===JSON.stringify(value))return;
    flushDraft();
    setFormValue({kind:"form",id:field.name,name:field.name,widget:[],value:next,...base,opacity:1});
  }
  if (field.kind==="checkbox") return <input aria-label={label} type="checkbox" checked={Boolean(value)} disabled={disabled} onChange={(event)=>update(event.target.checked)}/>;
  if (field.kind==="radio"&&radioValue) return <input aria-label={label+" "+radioValue} type="radio" checked={value===radioValue} disabled={disabled} onChange={()=>update(radioValue)}/>;
  if (field.options) return <select aria-label={label} multiple={field.multiple} value={field.multiple?(Array.isArray(value)?value:[]):Array.isArray(value)?value[0]??"":String(value)}
    disabled={disabled} onChange={(event)=>update(field.kind==="radio"?event.target.value:Array.from(event.currentTarget.selectedOptions).map(({value})=>value).filter(Boolean))}>
    {!field.multiple&&<option value="">Choose…</option>}{field.options.map((option)=><option key={option}>{option}</option>)}
  </select>;
  if(field.kind==="multiline")return <textarea aria-label={label} key={String(value)} defaultValue={String(value)} disabled={disabled} onBlur={(event)=>update(event.target.value)}/>;
  if(field.kind==="text")return <input aria-label={label} key={String(value)} defaultValue={String(value)} disabled={disabled} onBlur={(event)=>update(event.target.value)}/>;
  return <span>Unsupported or read-only field</span>;
}

export function FormPanel({fields,close}: {fields:FormField[];close:()=>void}) {
  return <aside className="side details edit-properties" aria-label="Fill PDF forms">
    <div className="side-title">Fill PDF forms <IconButton label="Close form panel" onClick={close}><X size={15}/></IconButton></div>
    <div className="property-body">{fields.map((field)=><label key={field.name}>{field.name}{field.required?" (required)":""}
      <FormInput field={field}/>
    </label>)}</div>
  </aside>;
}
