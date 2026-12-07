import { useEffect,useState } from "react";
import type { PDFPageProxy } from "pdfjs-dist";
import type { FormField } from "@/lib/editing/forms";
import { FormInput } from "./advanced";

interface Widget { id:string; fieldName:string; rect:number[]; buttonValue?:string }
export function FormWidgets({page,fields}: {page:PDFPageProxy; fields:FormField[]}) {
  const [widgets,setWidgets]=useState<Widget[]>([]);
  useEffect(()=>{
    let active=true;
    void page.getAnnotations({intent:"display"}).then((annotations)=>{
      if(active)setWidgets((annotations as (Widget&{subtype:string})[]).filter((annotation)=>annotation.subtype==="Widget"&&annotation.rect?.length===4));
    }).catch(()=>{});
    return ()=>{active=false;};
  },[page]);
  const view=page.getViewport({scale:1});
  return widgets.map((widget)=>{
    const field=fields.find(({name,kind})=>name===widget.fieldName&&kind!=="unsupported");
    if(!field)return null;
    const [x,y,r,b]=view.convertToViewportRectangle(widget.rect);
    return <foreignObject key={widget.id} className="pdf-form-widget" x={Math.min(x,r)} y={Math.min(y,b)} width={Math.abs(r-x)} height={Math.abs(b-y)}>
      <FormInput field={field} inline radioValue={widget.buttonValue}/>
    </foreignObject>;
  });
}

