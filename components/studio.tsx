"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Moon, Sun } from "lucide-react";
import { Home } from "@/components/landing/home";
import { Button } from "@/components/ui/button";
import { flushDraft,isDirty, useEditing } from "@/stores/editing";
import { useView } from "@/stores/view";
import type { SavedSession } from "@/lib/intelligence/sessions";
import type { UtilityInput,UtilityKind } from "@/lib/management/utility-types";
import { validatePdf } from "@/lib/pdf/files";

const Workspace = dynamic(() => import("@/components/editor/workspace"), {
  ssr: false,
  loading: () => <main className="startup" role="status">Opening workspace…</main>,
});

const Utilities = dynamic(() => import("@/components/editor/management/utilities"), {ssr:false});

const SessionManager=dynamic(()=>import("@/components/editor/intelligence/session-manager"),{ssr:false});

export function Studio({ github, year }: { github?: string; year: number }) {
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const depth = useRef(0);
  const [tool,setTool]=useState<{kind:UtilityKind;input?:UtilityInput}|null>(null);
  const openTool=(kind:UtilityKind,input?:UtilityInput)=>setTool({kind,input});
  const [sessions,setSessions]=useState(false);
  const [restore,setRestore]=useState<SavedSession|null>(null);
  const locked=useEditing((state)=>state.locked);
  const [editor, setEditor] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [theme, setTheme] = useState("system");
  const dirty = useEditing(isDirty);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("pdf-studio-theme");
      if (saved === "light" || saved === "dark") document.documentElement.dataset.theme = saved;
    } catch { /* Use the system theme when preferences are unavailable. */ }
  }, []);

  useEffect(() => {
    if (!dirty) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);

  function acceptDiscard() {
    return !isDirty(useEditing.getState()) || window.confirm("Discard unsaved edits to this PDF?");
  }

  function toggleTheme() {
    const active = document.documentElement.dataset.theme ??
      (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = active === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("pdf-studio-theme", next); } catch { /* Theme is still active. */ }
    setTheme(next);
  }

  async function open(candidate?: File) {
    if (!candidate) return;
    const attempt = ++generation.current;
    setError("");
    try {
      await validatePdf(candidate);
      if (attempt !== generation.current) return;
      if (!acceptDiscard()) return;
      setRestore(null);
      setFile(candidate);
      setEditor(true);
    } catch (cause) {
      if (attempt === generation.current) setError(cause instanceof Error ? cause.message : "Unable to read this file.");
    }
  }

  function closeFile() {
    if (!acceptDiscard()) return false;
    generation.current++;
    setError("");
    setRestore(null);
    setFile(null);
    return true;
  }

  function resume(record:SavedSession){
    if(!acceptDiscard())return;
    generation.current++;setError("");setRestore(record);setFile(record.file);setEditor(true);setSessions(false);
  }

  const choose = useCallback(() => input.current?.click(), []);
  useEffect(() => {
    if (editor) return;
    function openShortcut(event:KeyboardEvent){
      if(event.defaultPrevented||!(event.ctrlKey||event.metaKey)||event.altKey||event.key.toLowerCase()!=="o")return;
      if(document.querySelector("dialog[open]")||(event.target as Element|null)?.closest("input,select,textarea,[contenteditable]"))return;
      event.preventDefault();
      choose();
    }
    window.addEventListener("keydown",openShortcut);
    return ()=>window.removeEventListener("keydown",openShortcut);
  },[choose,editor]);
  const themeButton = <Button className="icon-button" onClick={toggleTheme} aria-label="Toggle theme" title="Toggle theme">
    {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
  </Button>;

  return <div
    onDragEnter={(event) => { if (!event.dataTransfer.types.includes("Files")) return; event.preventDefault(); depth.current++; setDragging(true); }}
    onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
    onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false); }}
    onDrop={(event) => {
      if (!event.dataTransfer.files.length) return;
      event.preventDefault();
      depth.current = 0;
      setDragging(false);
      void open(event.dataTransfer.files[0]);
    }}>
    <input ref={input} type="file" accept=".pdf,application/pdf" hidden aria-label="Choose a PDF file" onChange={(event) => {
      void open(event.currentTarget.files?.[0]);
      event.currentTarget.value = "";
    }} />
    {editor ? <Workspace file={file} choose={choose} close={closeFile} home={() => { if (closeFile()) setEditor(false); }}
      theme={themeButton} dragging={dragging} fileError={error} openResult={(result)=>void open(result)} openTool={openTool} restore={restore} openSessions={()=>setSessions(true)} />
      : <Home choose={choose} enter={() => setEditor(true)} theme={themeButton} dragging={dragging} error={error} github={github} year={year} openTool={openTool} openSessions={()=>setSessions(true)} />}
    {sessions&&<SessionManager close={()=>setSessions(false)} resume={resume} snapshot={file&&!locked?()=>{
      flushDraft();const view=useView.getState();return {file,edits:useEditing.getState().current,view:{page:view.page,zoom:view.zoom,single:view.single,thumbnails:view.thumbnails}};
    }:undefined}/>}
    {tool&&<Utilities kind={tool.kind} input={tool.input} close={()=>setTool(null)} open={(result)=>void open(result)} />}
  </div>;
}

