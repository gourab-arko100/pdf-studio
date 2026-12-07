import { useEffect,useRef,useState } from "react";
import type { PDFDocumentLoadingTask,PDFDocumentProxy } from "pdfjs-dist";
import type { Edits } from "@/lib/editing/model";
import type { PagePlan } from "@/lib/management/pages";
import { PAGE_PLAN } from "@/lib/management/pages";
import { buildPdfBlob } from "@/lib/editing/export-client";
import { loadDocument, type createViewer } from "@/lib/pdf/engine";
import { useView } from "@/stores/view";

type Engine = Awaited<ReturnType<typeof createViewer>>;
interface Preview { source:PDFDocumentProxy; plan:PagePlan; native:string; pdf:PDFDocumentProxy }

export function useManagedPreview(file:File|null, original:PDFDocumentProxy|null, engine:React.RefObject<Engine|null>, plan:PagePlan|undefined,
  notify:(message:string)=>void,native="") {
  const [preview,setPreview]=useState<Preview|null>(null);
  const [error,setError]=useState("");
  const attached=useRef<{source:PDFDocumentProxy;plan:PagePlan;native:string;task:PDFDocumentLoadingTask}|null>(null);
  useEffect(()=>{
    if(!file||!original)return;
    return ()=>{
      const old=attached.current;
      if(old?.source===original){attached.current=null;void old.task.destroy().catch(()=>{});}
    };
  },[file,original]);
  useEffect(()=>{
    if(!file||!original||!engine.current)return;
    const controller=new AbortController();
    const current=engine.current;
    let pending:PDFDocumentLoadingTask|undefined;
    if(!plan){
      const previous=attached.current;
      if(previous?.source===original){
        const entry=previous.plan.pages[useView.getState().page-1];
        const target=entry?.sourceId===previous.plan.mainId?entry.sourceIndex+1:1;
        current.events.on("pagesinit",()=>current.go(target),{once:true});
        current.setDocument(original);
        useView.setState({total:original.numPages,page:target});
        attached.current=null;
        void previous.task.destroy().catch(()=>{});
      }
      return;
    }
    queueMicrotask(()=>{if(!controller.signal.aborted)setError("");});
    if(attached.current?.source===original&&attached.current.plan===plan&&attached.current.native===native)return ()=>controller.abort();
    void (async ()=>{
      const result=await buildPdfBlob({operation:"export",file,edits:{...JSON.parse(native||"{}") as Edits,[PAGE_PLAN]:{index:0,rotation:0,objects:[],plan}}},controller.signal);
      const bytes=await result.arrayBuffer();
      controller.signal.throwIfAborted();
      pending=loadDocument(bytes);
      const pdf=await pending.promise;
      if(pdf.numPages!==plan.pages.length)throw new Error("The page preview did not match the working order.");
      await pdf.getPage(1);
      controller.signal.throwIfAborted();
      if(engine.current!==current)return;
      const old=attached.current;
      const previousIndex=useView.getState().page-1;
      const pageId=old?.plan.pages[previousIndex]?.id;
      const nextIndex=pageId?plan.pages.findIndex(({id})=>id===pageId):-1;
      const target=Math.min(pdf.numPages,Math.max(1,(nextIndex>=0?nextIndex:previousIndex)+1));
      current.events.on("pagesinit",()=>{if(engine.current===current&&attached.current?.task===task)current.go(target);},{once:true});
      const task=pending;
      attached.current={source:original,task,plan,native};
      pending=undefined;
      current.setDocument(pdf);
      useView.setState({total:pdf.numPages,page:target});
      setPreview({source:original,plan,pdf,native});
      if(old)void old.task.destroy().catch(()=>{});
    })().catch((cause)=>{
      if(controller.signal.aborted)return;
      const message=cause instanceof Error?cause.message:"The working pages could not be previewed.";
      setError(message);notify(message);
      if(pending){void pending.destroy().catch(()=>{});pending=undefined;}
    });
    return ()=>{controller.abort();if(pending)void pending.destroy().catch(()=>{});};
  },[engine,file,notify,original,plan,native]);
  const active=plan&&preview?.source===original ?preview:null;
  return { pdf:active?.pdf??original, shown:active?.plan, pending:!!plan&&(active?.plan!==plan||active.native!==native)&&!error, error:plan?error:"" };
}

