import { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Button } from "@/components/ui/button";
import { downloadOriginal } from "@/lib/pdf/files";
import { buildEditedPdf, inspectPdf } from "@/lib/editing/export-client";
import { prepareImage } from "@/lib/editing/images";
import type { PagePlan, SourceInfo } from "@/lib/management/pages";
import type { SavedSession } from "@/lib/intelligence/sessions";
import type { FormField } from "@/lib/editing/forms";
import { localToPage, type SignatureObject, type WatermarkObject, type Tool, type Edits } from "@/lib/editing/model";
import { stablePageId } from "@/lib/pdf/geometry";
import { AdvancedDialog, FormPanel } from "./advanced";
import { markSelection } from "./selection-markup";
import { addBatch, duplicateSelection, flushDraft, hasObjects, history, removeSelection, resetEditor, selectedObject, setTool, useEditing } from "@/stores/editing";
import { useView } from "@/stores/view";
import type { PendingImage } from "./page-overlay";

export function useEditSession(file: File | null, pdf: PDFDocumentProxy | null, notify: (message: string) => void, display = pdf, shown?: PagePlan, restore?: SavedSession | null) {
  const session = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const filename = useRef<HTMLInputElement>(null);
  const running = useRef<AbortController|null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [exportError, setExportError] = useState("");
  const [signed, setSigned] = useState(false);
  const nudging = useRef(false);
  const [sourceInfo,setSourceInfo]=useState<SourceInfo|null>(null);
  const [fields,setFields] = useState<FormField[]>([]);
  const [showForms,setShowForms] = useState(false);
  const [advanced,setAdvanced] = useState<"signature"|"watermark"|null>(null);
  const [signature,setSignature] = useState<SignatureObject|null>(null);
  const flatten = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<PendingImage | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    resetEditor(file ? "Checking whether this PDF can be edited…" : "");
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setPending(null); setSignature(null); setAdvanced(null); setSourceInfo(null); setFields([]); setShowForms(false); setSigned(false); setBusy(false); setProgress(""); setExportError("");
      dialog.current?.close();
    });
    if (file && pdf) void pdf.getMetadata().then(async ({ info }) => {
      controller.signal.throwIfAborted();
      const metadata = info as { EncryptFilterName?: string | null; IsSignaturesPresent?: boolean };
      if (metadata.EncryptFilterName) {
        throw new Error("This encrypted PDF is available for viewing only. Editing and edited export are disabled.");
      }
      const result = await inspectPdf(file, controller.signal);
      return { ...result, signed: result.signed || Boolean(metadata.IsSignaturesPresent) };
    }).then(({signed,fields,source}) => {
      if (controller.signal.aborted) return;
      if(restore?.file===file){
        useEditing.setState({locked:"",current:restore.edits,saved:restore.edits});
        useView.setState(restore.view);
      }else useEditing.setState({ locked: "" });
      setSigned(signed);
      setFields(fields);
      setSourceInfo(source);
    }).catch((cause) => {
      if (!controller.signal.aborted) useEditing.setState({ locked: cause instanceof Error ? cause.message : "This PDF is view-only." });
    });
    return () => { controller.abort(); running.current?.abort(); running.current = null; resetEditor(); };
  }, [file, pdf, restore]);

  function chooseImage() {
    const controller = session.current;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp";
    input.setAttribute("aria-label", "Choose image to insert");
    input.addEventListener("change", () => {
      const source = input.files?.[0];
      if (!source) return;
      void prepareImage(source).then((image) => {
        if (controller?.signal.aborted) return;
        flushDraft();
        setPending(image);
        useView.setState({ hand: false });
        setTool("image");
      }).catch((cause) => {
        if (!controller?.signal.aborted) notify(cause instanceof Error ? cause.message : "Unable to read the image.");
      });
    }, { once: true });
    input.click();
  }

  const openExport = useCallback(() => {
    flushDraft();
    const state = useEditing.getState();
    if (!file || (!hasObjects(state.current) && !fields.length) || state.locked || running.current || dialog.current?.open) return;
    setProgress(""); setExportError("");
    if (filename.current) filename.current.value = file.name.replace(/\.pdf$/i, "") + "-edited.pdf";
    if (flatten.current) flatten.current.checked = false;
    dialog.current?.showModal();
  }, [file, fields.length]);

  async function save() {
    const controller = session.current;
    const { current, locked } = useEditing.getState();
    if (!controller || !pdf || !file || locked || running.current) return;
    if (!hasObjects(current) && !flatten.current?.checked) {setExportError("Add edits or select form flattening before exporting.");return;}
    const name = (filename.current?.value ?? "").trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, "_");
    if (!name) { setExportError("Enter a filename."); return; }
    const job = new AbortController();
    running.current = job;
    setBusy(true); setExportError("");
    try {
      const blob = await buildEditedPdf(file, pdf, current, job.signal, setProgress, flatten.current?.checked ?? false);
      if (job.signal.aborted) return;
      downloadOriginal(new File([blob], /\.pdf$/i.test(name) ? name : name + ".pdf", { type: "application/pdf" }));
      useEditing.setState({ saved: current });
      dialog.current?.close();
      notify("Edited PDF downloaded.");
    } catch (cause) {
      if (!job.signal.aborted) setExportError(cause instanceof Error ? cause.message : "Export failed. Try again.");
    } finally {
      if (running.current === job) { running.current = null; setBusy(false); setProgress(""); }
    }
  }

  function cancelExport(){
    const job=running.current;
    if(job){
      job.abort();
      notify("Export cancelled. Your edits are ready to export again.");
    }
    dialog.current?.close();
  }

  useEffect(() => {
    function editingKeys(event: KeyboardEvent) {
      if (event.defaultPrevented || dialog.current?.open || document.querySelector("dialog[open]")) return;
      if (event.key === "Escape" && !document.querySelector(".search-panel") && !document.fullscreenElement) {
        if (useEditing.getState().tool !== "read") { flushDraft(); setTool("read"); setPending(null); }
        return;
      }
      if ((event.target as Element | null)?.closest("input, textarea, select, [contenteditable]")) return;
      const state = useEditing.getState();
      if (state.locked || !pdf || running.current || event.altKey) return;
      const key = event.key.toLowerCase();
      if (event.metaKey || event.ctrlKey) {
        if (key === "s" && (hasObjects(state.current) || fields.length)) { event.preventDefault(); openExport(); }
        if (key === "z" || key === "y") { event.preventDefault(); history(key === "y" || event.shiftKey ? "redo" : "undo"); }
        if (key === "d" && state.selection) { event.preventDefault(); duplicateSelection(); }
        return;
      }
      const selection = selectedObject(state);
      if (!selection) return;
      if (key === "delete" || key === "backspace") { event.preventDefault(); removeSelection(); }
      const multiplier = event.shiftKey ? 10 : 1;
      const delta = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, 1], arrowdown: [0, -1] }[key];
      if (delta) {
        event.preventDefault();
        // Arrow keys use the displayed page orientation. The edit still stores PDF coordinates.
        const page = state.selection ? state.current[state.selection.page] : null;
        if (!page) return;
        const theta = page.rotation * Math.PI / 180;
        const [x, y] = delta;
        nudging.current = true;
        useEditing.setState({ draft: { ...selection,
          x: selection.x + (x * Math.cos(theta) - y * Math.sin(theta)) * multiplier,
          y: selection.y + (x * Math.sin(theta) + y * Math.cos(theta)) * multiplier,
        } });
      }
    }
    function finishNudge(event?: KeyboardEvent) {
      if (!nudging.current || (event && !event.key.startsWith("Arrow"))) return;
      nudging.current = false;
      flushDraft();
    }
    const finishOnBlur = () => finishNudge();
    window.addEventListener("keydown", editingKeys);
    window.addEventListener("keyup", finishNudge);
    window.addEventListener("blur", finishOnBlur);
    return () => {
      window.removeEventListener("keydown", editingKeys);
      window.removeEventListener("keyup", finishNudge);
      window.removeEventListener("blur", finishOnBlur);
    };
  }, [openExport, pdf, fields.length]);

  async function activate(tool: Tool, range?: Range) {
    const controller=session.current;
    if (!controller || !display || useEditing.getState().locked) return;
    useView.setState({hand:false});
    setShowForms(false);
    flushDraft();
    try {
      if ((tool==="highlight"||tool==="underline"||tool==="strike") &&
          await markSelection(display,tool,controller.signal,range,shown?.pages.map(({id})=>id))) return;
      if (!controller.signal.aborted) setTool(tool);
    } catch { if (!controller.signal.aborted) notify("Unable to mark the selected text. Drag a manual markup region instead."); }
  }

  async function applyWatermark(object:WatermarkObject,numbers:number[],position:string) {
    if(!display||!session.current) return;
    const signal=session.current.signal;
    const entries: [string,Edits[string]][]=[];
    for(const number of numbers){
      signal.throwIfAborted();
      const page=await display.getPage(number);
      const view=page.getViewport({scale:1});
      const [x,y]=view.convertToPdfPoint(view.width/2,view.height*(position==="top"?.16:position==="bottom"?.84:.5));
      const factor=Math.min(1,(view.width/page.userUnit)*.82/object.width,(view.height/page.userUnit)*.58/object.height);
      const width=object.width*factor,height=object.height*factor;
      const angle=page.rotate+object.angle;
      const anchor=localToPage({x,y,angle,width,height},-width/2,-height/2);
      const fitted={...object,...anchor,width,height,angle,id:crypto.randomUUID(),...(object.medium==="text"?{size:object.size*factor}:{})};
      entries.push([shown?.pages[number-1]?.id ?? stablePageId(display.fingerprints[0]??"active",page),{index:number-1,rotation:page.rotate,objects:[fitted]}]);
    }
    signal.throwIfAborted();
    setTool("select");
    addBatch(Object.fromEntries(entries) as Edits);
  }

  return {
    sourceInfo, pending, signature, clearPending: () => {setPending(null);setSignature(null);},
    activate, openSignature:()=>setAdvanced("signature"), openWatermark:()=>setAdvanced("watermark"),
    hasForms:fields.length>0, inlineFields: showForms?fields:undefined, openForms:()=>{flushDraft();useView.setState({hand:false});setTool("read");setShowForms(true);},
    formPanel: showForms && <FormPanel fields={fields} close={()=>setShowForms(false)}/>,
    advancedDialog: advanced && display && <AdvancedDialog kind={advanced} total={display.numPages} current={useView.getState().page}
      close={()=>setAdvanced(null)} signature={(object)=>{setSignature(object);useView.setState({hand:false});setTool("signature");}} watermark={applyWatermark}/>, chooseImage, openExport, busy,
    reset: () => { if (window.confirm("Reset all edits for this PDF?")) { resetEditor(""); setPending(null); } },
    signed,
    exportDialog: <dialog ref={dialog} className="studio-dialog" aria-labelledby="edited-download-title"
      onCancel={(event) => { event.preventDefault(); cancelExport(); }}>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <h2 id="edited-download-title">Download edited PDF</h2>
        {signed && <p role="note">Editing can invalidate this PDF’s existing digital signatures.</p>}
        <label>Filename<input ref={filename} required disabled={busy} /></label>
        {!!fields.length && <label className="flatten-choice"><input type="checkbox" ref={flatten} disabled={busy || fields.some((field)=>field.kind==="unsupported")} /> Flatten form fields into page content</label>}
        {!!fields.length && <p>Flattening makes the exported fields non-editable.</p>}
        {progress && <p role="status">{progress}</p>}
        {exportError && <p role="alert" className="edit-error">{exportError}</p>}
        <div className="dialog-actions">
          <Button onClick={cancelExport}>{busy ? "Cancel export" : "Cancel"}</Button>
          <Button variant="primary" disabled={busy} type="submit">{busy ? "Exporting…" : "Export PDF"}</Button>
        </div>
      </form>
    </dialog>,
  };
}

