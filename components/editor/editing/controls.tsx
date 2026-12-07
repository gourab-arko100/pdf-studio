import { useRef } from "react";
import { ArrowDown, ArrowUp, Copy, Download, ImagePlus, MousePointer2, Redo2, RotateCcw, ScanLine, Square, Trash2, Type, Undo2, X } from "lucide-react";
import { IconButton } from "../toolbar";
import { Button } from "@/components/ui/button";
import { duplicateSelection, flushDraft, hasObjects, history, isDirty, removeSelection, reorderSelection,
  selectedObject, setTool, updateObject, useEditing } from "@/stores/editing";
import { useView } from "@/stores/view";
import { isImage, isText, isVector, type EditObject, type Tool } from "@/lib/editing/model";

export function EditControls({ chooseImage, exportDialog, reset, busy, activate: chooseTool, openSignature, openWatermark, openForms, hasForms }: {
  chooseImage: () => void; exportDialog: () => void; reset: () => void; busy: boolean; activate: (tool:Tool, range?:Range)=>void;
  openSignature:()=>void;openWatermark:()=>void;openForms:()=>void;hasForms:boolean;
}) {
  const range = useRef<Range | undefined>(undefined);
  const { tool, locked, past, future, current, selection } = useEditing();
  function activate(target: Tool) {
    flushDraft();
    useView.setState({ hand: false });
    setTool(tool === target ? "read" : target);
  }
  return <div className="edit-strip" role="group" aria-label="Editing tools">
    <div className="edit-tools">
      <IconButton label="Select objects" disabled={!!locked || busy} pressed={tool === "select"} onClick={() => activate("select")}><MousePointer2 size={17} /></IconButton>
      <IconButton label="Add text" disabled={!!locked || busy} pressed={tool === "text"} onClick={() => activate("text")}><Type size={17} /></IconButton>
      <IconButton label="Visual text replacement" disabled={!!locked || busy} pressed={tool === "replace"} onClick={() => activate("replace")}><ScanLine size={17} /></IconButton>
      <IconButton label="Add image" disabled={!!locked || busy} pressed={tool === "image"} onClick={chooseImage}><ImagePlus size={17} /></IconButton>
      <IconButton label="Whiteout" disabled={!!locked || busy} pressed={tool === "whiteout"} onClick={() => activate("whiteout")}><Square size={16} /></IconButton>
    </div>
    <div className="edit-tools">
      <IconButton label="Undo edit" disabled={!past.length || !!locked || busy} onClick={() => history("undo")}><Undo2 size={17} /></IconButton>
      <IconButton label="Redo edit" disabled={!future.length || !!locked || busy} onClick={() => history("redo")}><Redo2 size={17} /></IconButton>
      <IconButton label="Delete selected object" disabled={!selection || !!locked || busy} onClick={removeSelection}><Trash2 size={16} /></IconButton>
      <IconButton label="Reset changes" disabled={!hasObjects(current) || !!locked || busy} onClick={reset}><RotateCcw size={16} /></IconButton>
    </div>
    <select className="markup-menu" aria-label="Markup tools" disabled={!!locked||busy} value={["read","select","text","replace","image","whiteout","signature","note"].includes(tool)?"":tool}
      onPointerDown={()=>{const selection=window.getSelection();range.current=selection?.rangeCount?selection.getRangeAt(0).cloneRange():undefined;}}
      onChange={(event)=>{if(event.target.value)chooseTool(event.target.value as Tool,range.current);range.current=undefined;}}>
      <option value="">Markup tools</option>
      <optgroup label="Text"><option value="highlight">Highlight</option><option value="underline">Underline</option><option value="strike">Strikethrough</option></optgroup>
      <optgroup label="Drawing"><option value="pen">Pen</option><option value="eraser">Eraser</option><option value="rectangle">Rectangle</option><option value="rounded">Rounded rectangle</option><option value="circle">Circle</option><option value="ellipse">Ellipse</option><option value="line">Line</option><option value="arrow">Arrow</option></optgroup>
    </select>
    <select className="markup-menu" aria-label="Document tools" disabled={!!locked||busy} value={tool==="signature"?"signature":tool==="note"?"note":""} onChange={(event)=>{
      const command=event.target.value;
      if(command==="native")chooseTool("native");
      if(command==="signature")openSignature();
      if(command==="watermark")openWatermark();
      if(command==="note")chooseTool("note");
      if(command==="forms")openForms();
    }}>
      <option value="">Document tools</option><option value="native">Edit Original Text · Experimental</option><option value="signature">Signature</option><option value="watermark">Watermark</option><option value="note">Sticky note</option><option value="forms" disabled={!hasForms}>Fill forms</option>
    </select>
    <Button className="export-trigger" disabled={(!hasObjects(current) && !hasForms) || !!locked || busy} onClick={exportDialog}>
      <Download size={16} /><span>Download edited PDF</span>
    </Button>
  </div>;
}

function Numeric({ label, value, min, max, step = 1, change }: {
  label: string; value: number; min: number; max: number; step?: number; change: (value: number) => void;
}) {
  return <label>{label}<input aria-label={label} type="number" min={min} max={max} step={step} key={value} defaultValue={Math.round(value * 100) / 100}
    onBlur={(event) => {
      const input = event.currentTarget;
      const number = input.valueAsNumber;
      if (Number.isFinite(number)) change(Math.max(min, Math.min(max, number)));
      input.value = String(Math.round((Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : value) * 100) / 100);
    }}
    onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>;
}

function Swatch({ label, value, display }: { label: string; value: string; display: (color: string) => void }) {
  return <label className="color-property">{label}<input type="color" value={value}
    onChange={(event) => display(event.target.value)} onBlur={flushDraft}
    onPointerUp={() => setTimeout(flushDraft, 0)} /></label>;
}

export function EditProperties() {
  const object = useEditing(selectedObject);
  const extra=useEditing((state)=>state.extra);
  const selection = useEditing((state) => state.selection);
  const order = useEditing((state) => selection ? state.current[selection.page]?.objects : undefined);
  if (!object) return null;
  if (extra.length) return <aside className="side details edit-properties" aria-label="Object properties">
    <div className="side-title">{extra.length+1} objects selected <IconButton label="Close object properties" onClick={()=>setTool("read")}><X size={15}/></IconButton></div>
    <div className="property-body">
      <p>Drag a selected object or use the arrow keys to move the selection.</p>
      <div className="property-actions">
        <IconButton label="Duplicate objects" onClick={duplicateSelection}><Copy size={16}/></IconButton>
        <IconButton label="Bring selection to front" onClick={()=>reorderSelection("front")}><ArrowUp size={16}/></IconButton>
        <IconButton label="Send selection to back" onClick={()=>reorderSelection("back")}><ArrowDown size={16}/></IconButton>
        <IconButton label="Delete objects" onClick={removeSelection}><Trash2 size={16}/></IconButton>
      </div>
    </div>
  </aside>;
  const index = order?.findIndex(({ id }) => object.id === id) ?? -1;
  const update = (patch: Partial<EditObject>) => {
    const current = selectedObject(useEditing.getState());
    if (current?.id === object.id) updateObject({ ...current, ...patch } as EditObject);
  };
  const preview = (patch: Partial<EditObject>) => {
    const current = selectedObject(useEditing.getState());
    if (current?.id === object.id) useEditing.setState({ draft: { ...current, ...patch } as EditObject });
  };
  const text = isText(object) ? object : undefined;
  const vector = isVector(object) || object.kind==="signature" && object.medium==="ink" ? object : null;
  return <aside className="side details edit-properties" aria-label="Object properties">
    <div className="side-title">Object properties
      <IconButton label="Close object properties" onClick={() => { flushDraft(); setTool("read"); }}><X size={15} /></IconButton>
    </div>
    <div className="property-body" key={object.id}>
      {object.kind === "replace" && <div className="replace-source">
        <strong>Extracted text</strong><p>{object.source}</p>
        <p>Visual replacement covers the source. The original text may remain extractable.</p>
      </div>}
      {text && <>
        {text.family==="Bengali"&&<p className="edit-note">Bengali exports as shaped vector outlines. The text stays editable here and appears as graphics in the exported PDF.</p>}
        <label>{object.kind === "replace" ? "Replacement text" : "Text"}
          <textarea aria-label={object.kind === "replace" ? "Replacement text" : "Text"} rows={3} value={text.text} onChange={(event) => {
            const value = event.currentTarget.value;
            const proposed = Math.max(text.height, value.split("\n").length * text.size * text.lineHeight);
            preview({ text: value, height: proposed } as Partial<EditObject>);
          }} onBlur={flushDraft} />
        </label>
        <label>Font family<select aria-label="Font family" value={text.family} onChange={(event) => update({ family: event.currentTarget.value as typeof text.family })}>
          {text.kind==="signature"&&<option value="Script">Great Vibes</option>}<option value="Sans">Liberation Sans</option><option value="Serif">Liberation Serif</option><option value="Mono">Liberation Mono</option><option value="Bengali">Noto Sans Bengali · vector</option>
        </select></label>
        <div className="property-grid">
          <Numeric label="Font size" value={text.size} min={4} max={300} change={(size) => update({ size, height: Math.max(size * 1.2, text.height) })} />
          <Numeric label="Line spacing" value={text.lineHeight} min={0.8} max={4} step={0.1} change={(lineHeight) => update({ lineHeight })} />
          <label>Alignment<select aria-label="Alignment" value={text.align} onChange={(event) => update({ align: event.currentTarget.value as typeof text.align })}>
            <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
          </select></label>
          <Swatch label="Text color" value={text.color} display={(color) => preview({ color })} />
        </div>
        <div className="property-grid">
          <label className="inline-property"><input type="checkbox" disabled={text.family==="Bengali"} checked={text.bold} onChange={(event) => update({ bold: event.currentTarget.checked })} /> Bold</label>
          <label className="inline-property"><input type="checkbox" disabled={text.family==="Bengali"} checked={text.italic} onChange={(event) => update({ italic: event.currentTarget.checked })} /> Italic</label>
        </div>
      </>}
      {(object.kind === "whiteout" || object.kind === "replace") && <Swatch label="Cover color" value={object.cover} display={(cover) => preview({ cover })} />}
      {vector && <>
        <Swatch label={vector.kind==="highlight"?"Highlight color":"Stroke color"} value={vector.kind==="highlight"?vector.fill??vector.color:vector.color}
          display={(color)=>preview(vector.kind==="highlight"?{color,fill:color}:{color})}/>
        {vector.kind!=="highlight"&&<Numeric label="Stroke width" value={vector.thickness} min={.25} max={80} step={.25} change={(thickness)=>update({thickness})}/>}
        {["rectangle","rounded","circle","ellipse"].includes(vector.kind)&&<>
          <label className="inline-property"><input type="checkbox" checked={!!vector.fill} onChange={(event)=>update({fill:event.target.checked?"#d4ead8":null})}/> Fill shape</label>
          {vector.fill&&<Swatch label="Fill color" value={vector.fill} display={(fill)=>preview({fill})}/>}
        </>}
      </>}
      {object.kind==="note"&&<>
        <label>Note text<textarea aria-label="Note text" value={object.text} onChange={(event)=>preview({text:event.target.value})} onBlur={flushDraft}/></label>
        <Swatch label="Note color" value={object.color} display={(color)=>preview({color})}/>
        <label className="inline-property"><input type="checkbox" checked={object.expanded} onChange={(event)=>update({expanded:event.target.checked})}/> Open note by default</label>
      </>}
      {object.kind === "whiteout" && <p className="edit-note">Whiteout visually covers content. Underlying data may still be recoverable.</p>}
      <div className="property-grid">
        <Numeric label="X position" value={object.x} min={-100000} max={100000} change={(x) => update({ x })} />
        <Numeric label="Y position" value={object.y} min={-100000} max={100000} change={(y) => update({ y })} />
        <Numeric label="Width" value={object.width} min={5} max={100000} change={(width) => update(isImage(object) && object.locked ? { width, height: width / object.aspect } : object.kind==="circle"?{width,height:width}:{ width })} />
        <Numeric label="Height" value={object.height} min={5} max={100000} change={(height) => update(isImage(object) && object.locked ? { height, width: height * object.aspect } : object.kind==="circle"?{height,width:height}:{ height })} />
        <Numeric label="Opacity %" value={object.opacity * 100} min={0} max={100} change={(opacity) => update({ opacity: opacity / 100 })} />
        {(isImage(object) || isVector(object) || object.kind==="signature" || object.kind==="watermark") && <Numeric label="Rotation °" value={object.angle} min={-360} max={360} change={(angle) => update({ angle })} />}
      </div>
      {isImage(object) && <label className="inline-property"><input type="checkbox" checked={object.locked}
        onChange={(event) => update({ locked: event.currentTarget.checked, aspect: object.width / object.height })} /> Lock aspect ratio</label>}
      <div className="property-actions">
        <IconButton label="Duplicate object" onClick={duplicateSelection}><Copy size={16} /></IconButton>
        <IconButton label="Bring forward" disabled={index === (order?.length ?? 0) - 1} onClick={() => reorderSelection(1)}><ArrowUp size={16} /></IconButton>
        <IconButton label="Send backward" disabled={index <= 0} onClick={() => reorderSelection(-1)}><ArrowDown size={16} /></IconButton>
        <IconButton label="Bring to front" onClick={()=>reorderSelection("front")}><ArrowUp size={14}/></IconButton>
        <IconButton label="Send to back" onClick={()=>reorderSelection("back")}><ArrowDown size={14}/></IconButton>
        <IconButton label="Delete object" onClick={removeSelection}><Trash2 size={16} /></IconButton>
      </div>
    </div>
  </aside>;
}

export function EditStatus() {
  const dirty = useEditing(isDirty);
  const locked = useEditing((state) => state.locked);
  const tool = useEditing((state) => state.tool);
  const instructions: Partial<Record<Tool,string>> = {
    read: "", select: "", native:"Click original PDF text to check whether it can be edited natively.", signature: "Click a page to place the visual signature.", note:"Click a page to place a note.", eraser:"Click an editor-created mark to erase it.", text: "Click a page to place a text box.",
    image: "Click a page to place the image.",
    replace: "Point at existing text and click to cover it. The original may remain extractable.",
    whiteout: "Drag a rectangle to cover content. Whiteout is a visual cover.",
  };
  const message=instructions[tool] ?? "Drag on the page to draw the selected mark.";
  if (!message && !dirty && !locked) return null;
  return <div className="edit-status" aria-live="polite">
    {dirty && <strong>Unsaved edits</strong>}{locked || message}
  </div>;
}

