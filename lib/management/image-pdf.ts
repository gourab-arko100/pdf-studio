import { clip, endPath, PDFDocument, popGraphicsState, pushGraphicsState, rectangle, rgb } from "pdf-lib";
export interface ImageSource { image: Blob; format:"jpg"|"png"; width:number; height:number }
export interface ImageSettings {
  size:[number,number] | null;
  orientation:"auto"|"portrait"|"landscape";
  margin:number;
  fit:"fit"|"fill";
  background:string|null;
}

export async function imagesToPdf(items:ImageSource[], settings:ImageSettings, progress:(text:string)=>void) {
  if(!items.length) throw new Error("Choose at least one image.");
  const pdf=await PDFDocument.create();
  for(const [index,item] of items.entries()){
    progress(`Adding image ${index+1} of ${items.length}…`);
    const source=await item.image.arrayBuffer();
    const image=await (item.format==="jpg"?pdf.embedJpg(source):pdf.embedPng(source));
    let [width,height]=settings.size??[item.width,item.height];
    if(!Number.isFinite(width)||!Number.isFinite(height)||Math.min(width,height)<1||Math.max(width,height)>14400){
      throw new Error("Choose PDF page dimensions between 1 and 14,400 pt.");
    }
    const landscape=settings.orientation==="auto"?item.width>item.height:settings.orientation==="landscape";
    if(landscape !== (width>=height)) [width,height]=[height,width];
    const margin=settings.margin;
    if(!Number.isFinite(margin)||margin<0||2*margin>=Math.min(width,height)) throw new Error("Margins leave no room for the image.");
    const page=pdf.addPage([width,height]);
    if(settings.background) {
      const hex=settings.background;
      const channels=[1,3,5].map((offset)=>parseInt(hex.slice(offset,offset+2),16)/255);
      page.drawRectangle({x:0,y:0,width,height,color:rgb(channels[0],channels[1],channels[2])});
    }
    const w=width-2*margin,h=height-2*margin;
    const ratio=(settings.fit==="fill"?Math.max:Math.min)(w/image.width,h/image.height);
    const dw=image.width*ratio, dh=image.height*ratio;
    page.pushOperators(pushGraphicsState(),rectangle(margin,margin,w,h),clip(),endPath());
    page.drawImage(image,{x:(width-dw)/2,y:(height-dh)/2,width:dw,height:dh});
    page.pushOperators(popGraphicsState());
  }
  return pdf.save();
}

