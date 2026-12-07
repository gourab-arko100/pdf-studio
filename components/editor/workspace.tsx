"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import dynamic from "next/dynamic";
import NativeDialog,{type NativeTarget} from "./intelligence/native-dialog";
import { findLocal,type SearchSource } from "@/lib/intelligence/matches";
import type { SavedSession } from "@/lib/intelligence/sessions";
import { ArrowDown, ArrowUp, CircleHelp, Download, FileText, FolderOpen, Info, LockKeyhole, Maximize2, Minimize2, X } from "lucide-react";
import { createViewer, loadDocument } from "@/lib/pdf/engine";
import { findText, type FindStatus } from "@/lib/pdf/search";
import { setZoom } from "@/lib/pdf/zoom";
import { downloadOriginal } from "@/lib/pdf/files";
import { useView } from "@/stores/view";
import { Brand } from "@/components/ui/brand";
import { Button } from "@/components/ui/button";
import { IconButton, Toolbar } from "./toolbar";
import { Metadata } from "./metadata";
import { Thumbnails } from "./thumbnails";
import { EditControls, EditProperties, EditStatus } from "./editing/controls";
import { PageOverlays,type TextHit } from "./editing/page-overlay";
import { PAGE_PLAN,sourcePages } from "@/lib/management/pages";
import type { UtilityInput,UtilityKind } from "@/lib/management/utility-types";
import { buildEditedPdf } from "@/lib/editing/export-client";
import { hasObjects } from "@/stores/editing";
import { Organizer, type OrganizerPanel } from "./management/organizer";
import { useManagedPreview } from "./use-managed-preview";
import { useEditSession } from "./editing/session";
import { flushDraft, setTool, useEditing } from "@/stores/editing";

const OcrPanel=dynamic(()=>import("./intelligence/ocr-panel"),{ssr:false});

type Engine = Awaited<ReturnType<typeof createViewer>>;
const shortcuts = [["Ctrl / ⌘ + O", "Open PDF"], ["Ctrl / ⌘ + F", "Search"], ["Ctrl / ⌘ + + or −", "Zoom in or out"],
  ["Ctrl / ⌘ + 0", "Reset to 100%"], ["Page Up / Down", "Previous or next page"], ["Escape", "Close search or dialog, cancel tool, or leave fullscreen"],
  ["Ctrl / ⌘ + Z", "Undo edit"], ["Ctrl / ⌘ + Shift + Z / Y", "Redo edit"],
  ["Ctrl / ⌘ + S", "Export edited PDF"], ["Ctrl / ⌘ + D", "Duplicate selected object"],
  ["Delete / Backspace", "Delete selected object"], ["Arrow keys", "Move selected object (Shift for larger steps)"]];

export default function Workspace({ file, choose, close, home, theme, dragging, fileError, openResult, openTool, restore, openSessions }: {
  file: File | null; choose: () => void; close: () => void; home: () => void; theme: React.ReactNode;
  dragging: boolean; fileError: string; openResult:(file:File)=>void; openTool:(kind:UtilityKind,input?:UtilityInput)=>void; restore?:SavedSession|null; openSessions:()=>void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const help = useRef<HTMLDialogElement>(null);
  const passwordDialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [searchSource,setSearchSource]=useState<SearchSource>("original");
  const [caseSensitive,setCaseSensitive]=useState(false);
  const [whole,setWhole]=useState(false);
  const [cursor,setCursor]=useState(0);
  const [smart,setSmart]=useState<{mode:"ocr"|"extract";selected?:number[]}|null>(null);
  const [nativeTarget,setNativeTarget]=useState<NativeTarget|null>(null);
  const [ocrHint,setOcrHint]=useState(false);
  const [found, setFound] = useState<FindStatus | null>(null);
  const [password, setPassword] = useState<{ send: (text: string) => void; wrong: boolean } | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(168);
  const view = useView();
  const plan = useEditing((state)=>state.current[PAGE_PLAN]?.plan);
  const locked=useEditing((state)=>state.locked);
  const [organizer,setOrganizer]=useState<OrganizerPanel|"pages"|null>(null);
  const entries=useEditing((state)=>state.current);
  const native=useMemo(()=>JSON.stringify(Object.fromEntries(Object.entries(entries).flatMap(([key,entry])=>{
    const objects=entry.objects.filter((object)=>object.kind==="native");
    return objects.length?[[key,{index:entry.index,rotation:entry.rotation,objects}]]:[];
  }))),[entries]);
  const preview=useManagedPreview(file,pdf,engine,plan,setNotice,native);
  const display=preview.pdf;
  const editing = useEditSession(file, pdf, setNotice, display, preview.shown,restore);
  const selection = useEditing((state) => state.selection);

  useEffect(() => {
    useView.setState({ thumbnails: matchMedia("(min-width: 851px)").matches, details: false });
  }, []);

  useEffect(() => {
    const lifecycle = new AbortController();
    let stale = false;
    let task: PDFDocumentLoadingTask | undefined;
    let current: Engine | undefined;
    let setupTimeout: ReturnType<typeof setTimeout> | undefined;
    const viewport = container.current;
    const viewer = surface.current;
    useView.setState({ page: 1, total: 0, scale: 1, zoom: "page-width", single: false, hand: false, search: false,showOcr:false,ocrFocus:null,searchFocus:null });
    queueMicrotask(() => {
      if (stale) return;
      setSmart(null);setNativeTarget(null);setSearchSource("original");setOrganizer(null); setPdf(null); setLoading(Boolean(file)); setError(""); setNotice(""); setQuery(""); setFound(null); setPassword(null);
    });
    async function open() {
      if (!file || !viewport || !viewer) return;
      try {
        const instance = await createViewer(viewport, viewer, lifecycle.signal, {
          ready: () => { clearTimeout(setupTimeout); if (!stale) setLoading(false); },
          find: (result) => { if (!stale) setFound(result); },
          renderFailed: () => { if (!stale) setNotice("A page could not render. Try a lower zoom or reopen the PDF."); },
        });
        if (stale) { instance.dispose(); return; }
        current = instance;
        engine.current = current;
        const bytes = await file.arrayBuffer();
        if (stale) return;
        task = loadDocument(bytes);
        task.onPassword = (send: (value: string) => void, reason: number) => {
          if (!stale) setPassword({ send: (text) => send(text), wrong: reason === 2 });
        };
        const document = await task.promise;
        if (stale) return;
        await document.getPage(1);
        if (stale) return;
        setupTimeout = setTimeout(() => {
          if (stale) return;
          setLoading(false);
          setNotice("Page setup is taking longer than expected. You can reopen the PDF or try a smaller document.");
        }, 30_000);
        current.setDocument(document);
        useView.setState({ total: document.numPages });
        setPdf(document);
      } catch (cause) {
        if (stale) return;
        setLoading(false);
        const message = cause instanceof Error ? cause.message : "";
        setError(/worker|module|fetch/i.test(message)
          ? "The PDF engine could not start. Reload the page and try again."
          : "This PDF could not be opened. It may be damaged, unsupported, or too large for this browser.");
      }
    }
    void open();
    return () => {
      stale = true;
      clearTimeout(setupTimeout);
      engine.current = null;
      current?.dispose();
      lifecycle.abort();
      void task?.destroy().catch(() => {});
    };
  }, [file]);

  useEffect(() => {
    const dialog = passwordDialog.current;
    if (password && !dialog?.open) dialog?.showModal();
    if (!password && dialog?.open) dialog.close();
    if (password && passwordInput.current) {
      passwordInput.current.value = "";
      passwordInput.current.focus();
    }
  }, [password]);

  useEffect(() => {
    if (view.search) searchInput.current?.focus();
    else {
      engine.current?.events.dispatch("findbarclose", {});
    }
  }, [view.search]);

  useEffect(() => {
    const events=engine.current?.events;
    if(!display||!view.search||!events)return;
    if(searchSource!=="original"){events.dispatch("findbarclose",{});return;}
    const replay=()=>findText(events,query,undefined,{caseSensitive,entireWord:whole});
    replay();
    events.on("pagesinit",replay);
    return ()=>events.off("pagesinit",replay);
  }, [display,view.search,query,searchSource,caseSensitive,whole]);

  useEffect(() => {
    const update = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  const go = useCallback((page: number) => {
    const viewer = engine.current?.viewer;
    if (!viewer?.pagesCount) return;
    if (!Number.isInteger(page) || page < 1 || page > viewer.pagesCount) {
      setNotice(`Enter a page number between 1 and ${viewer.pagesCount}.`);
      return;
    }
    setNotice("");
    engine.current?.go(page);
  }, []);

  const localResults=useMemo(()=>findLocal(entries,plan,searchSource,query,caseSensitive,whole),[entries,plan,searchSource,query,caseSensitive,whole]);
  useEffect(()=>{
    const result=view.search&&!preview.pending?localResults[cursor]:undefined;
    useView.setState({searchFocus:result?{page:result.page,frame:result.frame}:null});
    if(result)go(result.index+1);
  },[cursor,go,localResults,preview.pending,view.search]);

  useEffect(()=>{
    let active=true;
    if(display&&!preview.pending)void display.getPage(view.page).then((page)=>page.getTextContent()).then(({items})=>{
      if(active)setOcrHint(items.flatMap((item)=>"str" in item?[item.str]:[]).join("").replace(/\s/g,"").length<8);
    }).catch(()=>{if(active)setOcrHint(false);});
    return ()=>{active=false;};
  },[display,preview.pending,view.page]);

  const zoomTo = useCallback((zoom: string) => {
    if (engine.current) setZoom(engine.current.viewer, zoom);
  }, []);

  const bumpZoom = useCallback((delta: number) => {
    const scale = useView.getState().scale;
    zoomTo(String(Math.round(scale * (delta > 0 ? 1.2 : 1 / 1.2) * 100) / 100));
  }, [zoomTo]);

  function toggleSingle() {
    if (!engine.current) return;
    const single = !useView.getState().single;
    engine.current.setSingle(single);
    useView.setState({ single });
  }

  function toggleSearch() {
    const next = !useView.getState().search;
    useView.setState({ search: next });
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
      else setNotice("Fullscreen is unavailable in this browser.");
    } catch { setNotice("Fullscreen is unavailable in this browser."); }
  }

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (event.key === "Escape" && useView.getState().search) { useView.setState({ search: false }); return; }
      if ((event.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable]")) return;
      const state = useView.getState();
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        if (key === "o") { event.preventDefault(); choose(); }
        if (!state.total) return;
        if (key === "f") { event.preventDefault(); useView.setState({ search: true }); searchInput.current?.focus(); }
        if (key === "+" || key === "=" || key === "-" || key === "0") {
          event.preventDefault();
          if (key === "0") zoomTo("1");
          else bumpZoom(key === "-" ? -1 : 1);
        }
      } else if (!event.altKey && (key === "pageup" || key === "pagedown") && state.total) {
        event.preventDefault();
        go(Math.min(state.total, Math.max(1, state.page + (key === "pageup" ? -1 : 1))));
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [choose, go, zoomTo, bumpZoom]);

  function launchTool(kind:UtilityKind,selected?:number[]) {
    const source=file;
    const original=pdf;
    if(!source||!original||locked||preview.pending||preview.error||kind==="merge"||kind==="image-pdf"){openTool(kind);return;}
    openTool(kind,{name:source.name,current:view.page,pages:display?.numPages??original.numPages,selected,geometry:plan?.pages??editing.sourceInfo?.pages,document:(signal,progress)=>{
      const edits=useEditing.getState().current;
      return hasObjects(edits)?buildEditedPdf(source,original,edits,signal,progress):Promise.resolve(source);
    }});
  }

  async function inspectSelection(index:number,_key:string,hit:TextHit){
    const source=editing.sourceInfo;
    if(!pdf||!file||!source||!display)return;
    const mainId=pdf.fingerprints[0]??"active";
    const active=plan??{mainId,pages:sourcePages(source,mainId)};
    const page=active.pages[index];
    if(!page||page.sourceId==="blank"){setNotice("Blank pages do not contain original text.");return;}
    const original=page.source??file;
    const visible=hit.text.trim();
    try{
      const {items}=await (await display.getPage(index+1)).getTextContent();
      if(!items.some((item)=>"str" in item&&item.str.trim()===visible)){setNotice("The clicked text does not map to a complete selectable run.");return;}
    }catch{setNotice("The source text could not be checked.");return;}
    const prior=entries[page.id]?.objects.find((item)=>item.kind==="native"&&item.after===visible);
    setNativeTarget({source:original,sourceIndex:page.sourceIndex,pageId:page.id,index,before:prior?.kind==="native"?prior.before:visible,
      visible,frame:hit.frame,plan:active});
  }

  const search = (value: string, direction?: "previous" | "next") => {
    if(searchSource!=="original"){
      if(localResults.length)setCursor((old)=>(old+(direction==="previous"?-1:1)+localResults.length)%localResults.length);
      return;
    }
    if (engine.current) findText(engine.current.events, value, direction,{caseSensitive,entireWord:whole});
  };
  const panelStyle = { "--thumb-width": `${sidebarWidth}px` } as React.CSSProperties;

  return <main className="workspace" style={panelStyle}>
    <header className="app-bar">
      <button className="brand-link" onClick={home} aria-label="PDF Studio home"><Brand /></button>
      <div className="filename" title={file?.name}>{file?.name ?? "No document open"}</div>
      <div className="actions">
        <Button className="open-workspace" onClick={choose} aria-label="Open another PDF"><FolderOpen size={17} /><span>Open PDF</span></Button>
        <IconButton label="Download original PDF" disabled={!file} onClick={() => file && downloadOriginal(file)}><Download size={17} /></IconButton>
        <IconButton label="Document information" disabled={!pdf} pressed={view.details} onClick={() => { flushDraft(); setTool("read"); useView.setState({ details: !view.details, ...(matchMedia("(max-width: 850px)").matches && { thumbnails: false }) }); }}><Info size={17} /></IconButton>
        {theme}
        <IconButton label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"} onClick={() => void toggleFullscreen()}>{fullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</IconButton>
        <IconButton label="Keyboard shortcuts" onClick={() => help.current?.showModal()}><CircleHelp size={17} /></IconButton>
        <IconButton label="Close document" disabled={!file} onClick={close}><X size={18} /></IconButton>
      </div>
    </header>
    <Toolbar go={go} zoomTo={zoomTo} bumpZoom={bumpZoom} toggleSingle={toggleSingle} toggleSearch={toggleSearch} />
    <div className="workspace-tools">
      <select aria-label="PDF management tools" value="" onChange={(e)=>{const value=e.target.value; if(value==="rotate"){setOrganizer("pages");return;} if(value==="pages"||value==="crop"||value==="numbers"||value==="extract")setOrganizer(value);else if(value)launchTool(value as UtilityKind);}}>
        <option value="">PDF tools</option><option value="pages" disabled={!editing.sourceInfo||!!locked}>Organize PDF</option>
        <option value="rotate" disabled={!editing.sourceInfo||!!locked}>Rotate PDF</option>
        <option value="crop" disabled={!editing.sourceInfo||!!locked}>Crop PDF</option><option value="numbers" disabled={!editing.sourceInfo||!!locked}>Add Page Numbers</option>
        <option value="extract" disabled={!editing.sourceInfo||!!locked}>Extract Pages</option><option value="merge">Merge PDF</option><option value="split">Split PDF</option>
        <option value="image-pdf">Image to PDF</option><option value="pdf-image">PDF to Image</option><option value="compress">Compress PDF</option>
      </select>
      <Button disabled={!editing.sourceInfo||!!locked} onClick={()=>setOrganizer("pages")}>Organize pages</Button>
      <select aria-label="Intelligent tools" value="" onChange={(event)=>{const choice=event.target.value;if(choice==="sessions")openSessions();else if(choice==="ocr"||choice==="extract")setSmart({mode:choice});}}>
        <option value="">Text tools</option><option value="ocr" disabled={!display||!!locked||preview.pending}>Recognize text · OCR</option>
        <option value="extract" disabled={!display||!!locked||preview.pending}>Extract text</option><option value="sessions">Local sessions</option>
      </select>
      {display&&ocrHint&&!locked&&!preview.pending&&<Button onClick={()=>setSmart({mode:"ocr"})}>Recognize text</Button>}
    </div>
    <EditControls chooseImage={editing.chooseImage} exportDialog={editing.openExport} reset={editing.reset} busy={editing.busy||preview.pending||!!preview.error} activate={editing.activate} openSignature={editing.openSignature} openWatermark={editing.openWatermark} openForms={editing.openForms} hasForms={editing.hasForms} />
    <EditStatus />
    {editing.signed && <div className="edit-status">Editing can invalidate this PDF’s digital signatures.</div>}
    <div className="work-area">
      {view.thumbnails && display && <aside className="side thumbnails" aria-label="Pages">
        <div className="side-title">Pages <IconButton label="Close page thumbnails" onClick={() => useView.setState({ thumbnails: false })}><X size={15} /></IconButton></div>
        <Thumbnails key={display.fingerprints.join(":")} pdf={display} go={go} />
        <div className="resize-handle" role="separator" aria-label="Resize page thumbnails" aria-orientation="vertical" tabIndex={0}
          onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
          onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) setSidebarWidth(Math.max(120, Math.min(340, event.clientX))); }}
          onKeyDown={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") setSidebarWidth((width) => Math.max(120, Math.min(340, width + (event.key === "ArrowLeft" ? -12 : 12)))); }} />
      </aside>}
      <section className="document-area" aria-label="Document viewport">
        {view.search && <form className="search-panel enhanced-search" onSubmit={(event) => { event.preventDefault(); search(query, "next"); }}>
          <input ref={searchInput} value={query} aria-label="Search text" placeholder="Find in document…" onChange={(event) => {
            setQuery(event.target.value); setFound(null);setCursor(0);
          }} />
          <span aria-live="polite">{searchSource!=="original"&&query ? localResults.length?`${cursor+1} of ${localResults.length}`:"No matches" : query && found ? found.total ? `${found.current} of ${found.total}` : found.state === 1 ? "No matches" : "Searching…" : ""}</span>
          <IconButton label="Previous match" disabled={!query} onClick={() => search(query, "previous")}><ArrowUp size={16} /></IconButton>
          <IconButton label="Next match" type="submit" disabled={!query}><ArrowDown size={16} /></IconButton>
          <IconButton label="Close search" onClick={toggleSearch}><X size={16} /></IconButton>
          <div className="search-filters"><select aria-label="Search source" value={searchSource} onChange={(e)=>{setSearchSource(e.target.value as SearchSource);setCursor(0);setFound(null);}}>
            <option value="original">PDF text</option><option value="ocr">OCR text</option><option value="edited">Editor text</option><option value="replacement">Visual replacements</option>
          </select><label><input type="checkbox" checked={caseSensitive} onChange={(e)=>{setCaseSensitive(e.target.checked);setCursor(0);}}/> Match case</label>
          <label><input type="checkbox" checked={whole} onChange={(e)=>{setWhole(e.target.checked);setCursor(0);}}/> Whole word</label></div>
        </form>}
        <div ref={container} className={view.hand ? "viewer-scroll hand" : "viewer-scroll"} tabIndex={0} aria-label="PDF pages"
          onPointerDown={(event) => {
            if (!view.hand || event.button !== 0 || event.pointerType === "touch") return;
            const target = event.currentTarget;
            pan.current = { x: event.clientX, y: event.clientY, left: target.scrollLeft, top: target.scrollTop };
            target.setPointerCapture(event.pointerId);
            event.preventDefault();
          }}
          onPointerMove={(event) => {
            const origin = pan.current;
            if (!origin) return;
            event.currentTarget.scrollTo(origin.left + origin.x - event.clientX, origin.top + origin.y - event.clientY);
          }} onLostPointerCapture={() => { pan.current = null; }}>
          <div ref={surface} className="pdfViewer" />
        </div>
        {display && !preview.pending && !preview.error && <PageOverlays pdf={display} workingIds={preview.shown?.pages.map(({id})=>id)} native={inspectSelection} surfaceRef={surface} pending={editing.pending} signature={editing.signature} fields={editing.inlineFields} placed={editing.clearPending} notify={setNotice} />}
        {(preview.pending||preview.error) && <div className="working-mask" role="status">{preview.error?"Page preview unavailable. Undo the last page operation to recover.":"Updating working pages…"}</div>}
        {(!pdf || loading) && <div className="empty-state">
          <span className="upload-icon"><FileText size={26} /></span>
          <h1>{loading ? "Opening your PDF…" : error ? "Couldn’t open this PDF" : "Open a PDF to get started"}</h1>
          <p>{error || (loading ? "Preparing pages on this device." : "Drop a PDF into the workspace or browse your files.")}</p>
          {!loading && <Button variant="primary" onClick={choose}><FolderOpen size={16} /> Browse files</Button>}
        </div>}
        {dragging && <div className="drop-overlay">Drop to open PDF</div>}
      </section>
      {selection && <EditProperties />}
      {!selection && editing.formPanel}
      {!selection && !editing.formPanel && view.details && display && file && <aside className="side details" aria-label="Document information">
        <div className="side-title">Document information <IconButton label="Close document information" onClick={() => useView.setState({ details: false })}><X size={15} /></IconButton></div>
        <Metadata key={display.fingerprints.join(":")} pdf={display} file={file} />
      </aside>}
    </div>
    {(notice || fileError || (file && file.size > 100 * 1024 ** 2)) && <div className="notice" role="status">
      {fileError || notice || "Large PDF. Rendering and search may take longer on this device."}
      {notice && <IconButton label="Dismiss notification" onClick={() => setNotice("")}><X size={14} /></IconButton>}
    </div>}
    <footer className="status-bar">
      <span>{view.total ? `Page ${view.page} of ${view.total}` : "No pages"}</span>
      <span>{view.total ? `${Math.round(view.scale * 100)}%` : "—"}</span>
      <span role="status">{loading ? "Loading…" : error ? "Error" : pdf ? "Ready" : "Waiting for PDF"}</span>
      <span className="local"><LockKeyhole size={13} /> Local processing</span>
    </footer>
    {organizer && file && pdf && display && editing.sourceInfo && <Organizer file={file} original={pdf} pdf={display} info={editing.sourceInfo} plan={plan}
      previewBusy={preview.pending} pageNumber={view.page} close={()=>setOrganizer(null)} go={go} open={openResult} recognizeSelected={(selected)=>{setOrganizer(null);setSmart({mode:"ocr",selected});}} renderSelected={(numbers)=>{setOrganizer(null);launchTool("pdf-image",numbers);}} initialPanel={organizer==="pages"?undefined:organizer} />}
    {smart&&file&&display&&<OcrPanel mode={smart.mode} pdf={display} ids={preview.shown?.pages.map(({id})=>id)} current={view.page} selected={smart.selected}
      fileName={file.name} close={()=>setSmart(null)} go={go}/>}
    {nativeTarget&&<NativeDialog target={nativeTarget} close={()=>setNativeTarget(null)}/>}
    {editing.exportDialog}
    {editing.advancedDialog}
    <dialog ref={help} className="studio-dialog" aria-labelledby="shortcut-title">
      <div className="dialog-heading"><h2 id="shortcut-title">Keyboard shortcuts</h2><IconButton label="Close shortcuts" onClick={() => help.current?.close()}><X size={18} /></IconButton></div>
      <dl className="shortcut-list">{shortcuts.map(([keys, action]) => <div key={keys}><dt>{action}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>
    </dialog>
    <dialog ref={passwordDialog} className="studio-dialog" aria-label="Unlock document" onCancel={(event) => { event.preventDefault(); close(); }}>
      <form onSubmit={(event) => { event.preventDefault(); if (!passwordInput.current?.value) return; setPassword(null); password?.send(passwordInput.current.value); }}>
        <h2>Enter PDF password</h2>
        <p>{password?.wrong ? "That password didn’t work. Try again." : "This document requires a password to open."}</p>
        <input ref={passwordInput} type="password" aria-label="PDF password" required />
        <div className="dialog-actions"><Button onClick={close}>Cancel</Button><Button variant="primary" type="submit">Unlock PDF</Button></div>
      </form>
    </dialog>
  </main>;
}

