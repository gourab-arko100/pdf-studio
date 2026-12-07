import { useEffect, useState } from "react";
import { isVector, isText, isImage, type EditObject, type EditText, type EditImage } from "@/lib/editing/model";
import { strokePath, vectorPath } from "@/lib/editing/markup";
import { bengaliFont,bengaliOutlines } from "@/lib/intelligence/bengali";
import { fontName, layoutText, loadFont } from "@/lib/editing/fonts";

function ImageArt({ object }: { object: EditImage }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let active = true;
    const value = URL.createObjectURL(object.image);
    queueMicrotask(() => { if (active) setUrl(value); });
    return () => { active = false; URL.revokeObjectURL(value); };
  }, [object.image]);
  return url ? <image href={url} width={object.width} height={object.height}
    preserveAspectRatio="none" opacity={object.opacity} /> : null;
}

function TextArt({ object }: { object: EditText }) {
  const name = fontName(object);
  const [loaded, setLoaded] = useState<{ name: string; font: Awaited<ReturnType<typeof loadFont>>["font"] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void loadFont(name).then(async ({ bytes, font }) => {
      const face = await loadPreviewFont(name, bytes);
      if (active) { document.fonts.add(face); setLoaded({ name, font }); setError(""); }
    }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Font unavailable."); });
    return () => { active = false; };
  }, [name]);
  const layout = loaded?.name === name ? layoutText(object, loaded.font) : null;
  return <>
    {object.kind === "replace" && <rect width={object.width} height={object.height} fill={object.cover} />}
    {layout && !layout.missing && <g fill={object.color} opacity={object.opacity} fontFamily={name} fontSize={object.size}
      style={{ fontKerning: "none", fontVariantLigatures: "none", whiteSpace: "pre" }}>
      {layout.lines.map((line, index) => line.text && <text key={index} x={line.x} y={line.y}
        textLength={line.width} lengthAdjust="spacing">{line.text}</text>)}
    </g>}
    {(layout?.missing || error) && <text x={0} y={Math.min(object.size, 12)} fill="#a12b20" fontSize={11}>
      {error || "Unsupported characters"}
    </text>}
  </>;
}

const previewFaces = new Map<string, Promise<FontFace>>();
function loadPreviewFont(name: string, bytes: ArrayBuffer) {
  const existing = previewFaces.get(name);
  if (existing) return existing;
  const pending = new FontFace(name, bytes).load().catch((error: unknown) => { previewFaces.delete(name); throw error; });
  previewFaces.set(name, pending);
  return pending;
}

function BengaliArt({object}:{object:EditText}) {
  const [font,setFont]=useState<Awaited<ReturnType<typeof bengaliFont>>|null>(null);
  const [error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    void bengaliFont().then((value)=>{if(active)setFont(value);}).catch(()=>{if(active)setError("Bengali font unavailable");});
    return ()=>{active=false;};
  },[]);
  let path="",missing=false;
  if(font){
    try{const shaped=bengaliOutlines(object,font);path=shaped.path;missing=shaped.missing;}
    catch{missing=true;}
  }
  return <>
    {object.kind==="replace"&&<rect width={object.width} height={object.height} fill={object.cover}/>}
    {path&&<path data-shaped="bengali" d={path} fill={object.color} opacity={object.opacity}/>}
    {(missing||error)&&<text x={0} y={12} fill="#a12b20" fontSize={11}>{error||"Unsupported characters"}</text>}
  </>;
}

export function ObjectArt({ object }: { object: EditObject }) {
  if (isImage(object)) return <ImageArt object={object} />;
  if (object.kind === "whiteout") return <rect width={object.width} height={object.height} fill={object.cover} opacity={object.opacity} />;
  if (isText(object)) return object.family==="Bengali"?<BengaliArt object={object}/>:<TextArt object={object} />;
  if (object.kind === "note") return <g>
    <rect width={object.width} height={object.height} rx={3} fill={object.color} stroke="#57450d" strokeWidth={1}/>
    <path d="M 5 7 h 11 M 5 11 h 11 M 5 15 h 7" stroke="#272018" fill="none"/>
    {object.expanded && <text x={object.width + 4} y={13} fill="#202020" fontSize={11} stroke="#fff" strokeWidth={3} paintOrder="stroke">{object.text.split("\n")[0]}</text>}
  </g>;
  if (isVector(object)) return <path d={vectorPath(object.kind,object,object.points,object.regions,object.thickness)}
    fill={object.fill ?? "none"} stroke={object.color} strokeWidth={object.thickness} strokeLinecap="round" strokeLinejoin="round" opacity={object.opacity} />;
  if (object.kind === "signature" && object.medium === "ink") return <path
    d={object.strokes.map((stroke)=>strokePath(stroke.map(({x,y})=>({x:x*object.width,y:y*object.height})))).join(" ")}
    fill="none" stroke={object.color} strokeWidth={object.thickness} strokeLinecap="round" strokeLinejoin="round" opacity={object.opacity} />;
  return null;
}

