import { useEffect,useRef,useState } from "react";
import type { PDFDocumentProxy,RenderTask } from "pdfjs-dist";

export function PageThumb({pdf,number,limit=115}: {pdf?:PDFDocumentProxy;number:number;limit?:number}) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    const element=canvas.current;
    if(!element)return;
    const observer=new IntersectionObserver(([entry])=>setVisible(entry.isIntersecting),{rootMargin:"160px"});
    observer.observe(element);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    const canvasElement=canvas.current;
    if(!pdf||!visible||!canvasElement)return;
    let active=true;
    let task:RenderTask|undefined;
    void pdf.getPage(number).then((page)=>{
      if(!active)return;
      const base=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:Math.min(limit/base.width,limit/base.height)*Math.min(devicePixelRatio||1,2)});
      canvasElement.width=Math.max(1,Math.round(viewport.width));
      canvasElement.height=Math.max(1,Math.round(viewport.height));
      task=page.render({canvas:canvasElement,viewport,annotationMode:0});
      return task.promise;
    }).catch(()=>{});
    return ()=>{active=false;task?.cancel();canvasElement.width=1;canvasElement.height=1;};
  },[limit,number,pdf,visible]);
  return <canvas ref={canvas} width={1} height={1} className="manage-thumbnail" aria-hidden="true"/>;
}

