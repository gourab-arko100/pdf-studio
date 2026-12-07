import { useEffect,useRef,useState } from "react";
import { Button } from "@/components/ui/button";
import { probeNative } from "@/lib/editing/export-client";
import { commitNative } from "@/stores/editing";
import type { Frame } from "@/lib/editing/model";
import type { PagePlan } from "@/lib/management/pages";

export interface NativeTarget {source:File;sourceIndex:number;pageId:string;index:number;before:string;visible:string;frame:Frame;plan:PagePlan}
export default function NativeDialog({target,close}:{target:NativeTarget;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const lifecycle=useRef<AbortController|null>(null);
  const [supported,setSupported]=useState<{font:string;size:number}|null>(null);
  const [replacement,setReplacement]=useState(target.visible);
  const [error,setError]=useState("");
  const [working,setWorking]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();lifecycle.current=controller;
    dialog.current?.showModal();
    void probeNative(target.source,target.sourceIndex,target.before,controller.signal).then(setSupported).catch((cause)=>{
      if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:"This selection is unsupported.");
    });
    return ()=>controller.abort();
  },[target]);
  async function apply(){
    const signal=lifecycle.current?.signal;
    if(!signal||working||!supported||replacement===target.visible)return;
    setWorking(true);setError("");
    try{
      await probeNative(target.source,target.sourceIndex,target.before,signal,replacement);
      signal.throwIfAborted();
      commitNative(target.pageId,target.index,{...target.frame,id:crypto.randomUUID(),kind:"native",
        before:target.before,after:replacement,opacity:1},target.plan);
      close();
    }catch(cause){
      if(!signal.aborted){setError(cause instanceof Error?cause.message:"Native editing failed.");setWorking(false);}
    }
  }
  return <dialog ref={dialog} className="studio-dialog" aria-label="Edit original text" onCancel={(event)=>{event.preventDefault();close();}}>
    <form onSubmit={(event)=>{event.preventDefault();void apply();}}>
      <h2>Edit Original Text · Experimental</h2>
      <p>This changes an eligible source text operator. The original file and any earlier PDF objects remain separate. Use visual replacement for other text layouts.</p>
      <label>Original text<input value={target.before} readOnly/></label>
      {!supported&&!error&&<p role="status">Checking the original text stream…</p>}
      {supported&&<>
        <p>{supported.font} · {supported.size} pt · Printable ASCII replacements within the original width</p>
        <label>Native replacement<input value={replacement} onChange={(event)=>setReplacement(event.target.value)}/></label>
        <p aria-label="Native text preview" style={{fontFamily:supported.font.startsWith("Courier")?"monospace":supported.font.startsWith("Times")?"serif":"sans-serif"}}>{replacement}</p>
      </>}
      {error&&<p role="alert" className="edit-error">{error}</p>}
      <div className="dialog-actions"><Button onClick={close}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={!supported||working||replacement===target.visible}>Apply native edit</Button>
      </div>
    </form>
  </dialog>;
}

