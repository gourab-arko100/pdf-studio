import { degrees, popGraphicsState, pushGraphicsState, setTextRenderingMode, TextRenderingMode, type PDFFont, type PDFPage } from "pdf-lib";
import { loadFont } from "../editing/fonts";
import { localToPage, type SearchableObject } from "../editing/model";

export const canEmbedOcr=(text:string)=>/^[\x20-\x7e]+$/.test(text.trim());

export async function writeSearchable(page:PDFPage,object:SearchableObject,fonts:Map<string,PDFFont>){
  const face="LiberationSans-Regular";
  let font=fonts.get(face);
  if(!font){
    const {bytes}=await loadFont(face);
    font=await page.doc.embedFont(bytes,{subset:true,customName:face,features:{kern:false,liga:false}});
    fonts.set(face,font);
  }
  page.pushOperators(pushGraphicsState(),setTextRenderingMode(TextRenderingMode.Invisible));
  for(const line of object.lines){
    const text=line.text.trim();
    if(!canEmbedOcr(text))continue;
    const frame=line.frame;
    const size=Math.min(frame.height*.94,frame.width/font.widthOfTextAtSize(text,1));
    if(size<.5)continue;
    const baseline=localToPage(frame,0,frame.height*.86);
    page.drawText(text,{...baseline,font,size,rotate:degrees(frame.angle)});
  }
  page.pushOperators(popGraphicsState());
}

