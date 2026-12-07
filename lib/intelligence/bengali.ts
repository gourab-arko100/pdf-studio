import type { EditText } from "../editing/model";

type Command={command:string;args:number[]};
type Glyph={id:number;path:{commands:Command[]}};
type Position={xAdvance:number;yAdvance:number;xOffset:number;yOffset:number};
interface ShapingFont {
  unitsPerEm:number;
  ascent:number;
  layout(text:string,features?:string[],script?:string):{glyphs:Glyph[];positions:Position[]};
}

let pending:Promise<ShapingFont>|undefined;
export function bengaliFont(){
  if(!pending)pending=(async()=>{
    const [fontkit,asset]=await Promise.all([import("fontkit"),fetch("/studio-fonts/NotoSansBengali.ttf")]);
    if(!asset.ok)throw new Error("The Bengali font could not load.");
    return fontkit.create(new Uint8Array(await asset.arrayBuffer()) as Parameters<typeof fontkit.create>[0]) as unknown as ShapingFont;
  })().catch((cause)=>{pending=undefined;throw cause;});
  return pending;
}

const operators:Record<string,string>={moveTo:"M",lineTo:"L",quadraticCurveTo:"Q",bezierCurveTo:"C",closePath:"Z"};
export function bengaliOutlines(object:EditText,font:ShapingFont){
  const scale=object.size/font.unitsPerEm;
  const allowed=/^[\u000a\u0020-\u007e\u0980-\u09ff\u200c\u200d\u2010-\u2027\u0964\u0965]*$/u;
  const content=object.text.normalize("NFC").replace(/\t/g,"    ");
  if(!allowed.test(content))return {path:"",missing:true};
  const shaped=(text:string)=>{
    // Noto covers Bengali and Latin. Itemize script runs so Indic substitutions never consume Latin.
    return (text.match(/[\u0980-\u09ff\u200c\u200d\u0964\u0965]+|[^\u0980-\u09ff\u200c\u200d\u0964\u0965]+/gu)??[]).map((piece)=>font.layout(piece));
  };
  const widthOf=(runs:ReturnType<typeof shaped>)=>runs.flatMap(({positions})=>positions).reduce((sum,position)=>sum+position.xAdvance,0)*scale;
  const lines:string[]=[];
  for(const paragraph of content.split("\n")){
    let row="";
    for(const piece of paragraph.split(/( +)/)){
      if(!piece)continue;
      if(row.trim()&&widthOf(shaped(row+piece))>object.width){
        lines.push(row.trimEnd());row="";
      }
      if(row||piece.trim())row+=piece;
    }
    lines.push(row.trimEnd());
  }
  let path="";
  for(const [index,text] of lines.entries()){
    const runs=shaped(text);
    if(runs.some(({glyphs})=>glyphs.some(({id})=>id===0)))return {path:"",missing:true};
    const width=widthOf(runs);
    let x=object.align==="center"?(object.width-width)/2:object.align==="right"?object.width-width:0;
    let y=font.ascent*scale+index*object.size*object.lineHeight;
    for(const {glyphs,positions} of runs)for(const [i,glyph] of glyphs.entries()){
      const position=positions[i];
      for(const {command,args} of glyph.path.commands){
        const operator=operators[command];
        if(!operator)continue;
        const coordinates=args.map((value,j)=>+(j%2?y-(position.yOffset+value)*scale:x+(position.xOffset+value)*scale).toFixed(4));
        path+=operator+" "+coordinates.join(" ")+" ";
      }
      x+=position.xAdvance*scale;
      y-=position.yAdvance*scale;
    }
  }
  return {path,missing:false};
}

