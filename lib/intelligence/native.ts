import { decodePDFRawStream, PDFArray, PDFContentStream, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, StandardFonts, type PDFPage } from "pdf-lib";
import { openOriginal, hasSignature } from "../management/compose";

type Token={value:string;start:number;end:number};
const safeText=/^[\x20-\x7e]+$/;
const baseFonts=new Set<string>(Object.values(StandardFonts).filter((font)=>font!=="Symbol"&&font!=="ZapfDingbats"));
const unsupported="Native editing requires a unique, horizontal Base 14 text run with a supported encoding. Use Visual text replacement for this selection.";

function tokens(input:string):Token[] {
  // Token boundaries respect comments, hex strings, balanced literal strings, and delimiters.
  const result:Token[]=[];
  let cursor=0;
  const separator=/[\x00\t\n\r\f ()<>\[\]{}/%]/;
  while(cursor<input.length){
    const start=cursor;
    const c=input[cursor++];
    if(/[\x00\t\n\r\f ]/.test(c))continue;
    if(c==="%"){while(cursor<input.length&&!/[\n\r]/.test(input[cursor]))cursor++;continue;}
    if(c==="("){
      let depth=1;
      while(cursor<input.length&&depth){
        const next=input[cursor++];
        if(next==="\\"){cursor++;continue;}
        if(next==="(")depth++;
        else if(next===")")depth--;
      }
      if(depth)throw new Error(unsupported);
    }else if(c==="<"&&input[cursor]!=="<"){
      while(cursor<input.length&&input[cursor]!==">")cursor++;
      if(cursor===input.length)throw new Error(unsupported);
      cursor++;
    }else if((c==="<"||c===">")&&input[cursor]===c)cursor++;
    else if(c==="/"||!separator.test(c)){
      while(cursor<input.length&&!separator.test(input[cursor]))cursor++;
    }
    result.push({value:input.slice(start,cursor),start,end:cursor});
  }
  return result;
}

function asciiString(token:string) {
  if(token.startsWith("<")&&!token.startsWith("<<")){
    const bytes=token.slice(1,-1).replace(/\s/g,"");
    if(!/^(?:[0-9a-f]{2})+$/i.test(bytes))return null;
    return bytes.match(/../g)!.map((pair)=>String.fromCharCode(parseInt(pair,16))).join("");
  }
  if(token.startsWith("(")&&/^[^\\()]+$/.test(token.slice(1,-1)))return token.slice(1,-1);
  return null;
}

function decode(bytes:Uint8Array) {
  let value="";
  for(let start=0;start<bytes.length;start+=16384)value+=String.fromCharCode(...bytes.subarray(start,start+16384));
  return value;
}

const inheritedStateOperators=new Set(["Tc","Tw","Tz","Ts","Tr","cm","gs","Do","BDC","BMC","EMC"]);

function findRun(page:PDFPage,wanted:string) {
  if(!safeText.test(wanted))throw new Error(unsupported);
  const content=page.node.Contents();
  const references=content instanceof PDFArray ? Array.from({length:content.size()},(_,i)=>content.get(i)) : content?[page.node.get(PDFName.of("Contents"))??content]:[];
  const streams=references.map((item)=>page.doc.context.lookup(item));
  const matches:{ slot:number; raw:string; token:Token; face:StandardFonts; size:number }[]=[];
  let equal=0;
  for(const [slot,stream] of streams.entries()){
    if(stream instanceof PDFContentStream&&/^[qQ]$/.test(decode(stream.getUnencodedContents()).trim()))continue;
    if(!(stream instanceof PDFRawStream))throw new Error(unsupported);
    const raw=decode(decodePDFRawStream(stream).decode());
    const all=tokens(raw);
    if(all.some(({value})=>value==="BI"))throw new Error("Native editing is disabled for streams containing inline images.");
    if(all.some(({value})=>inheritedStateOperators.has(value)))throw new Error("This page uses transformations, inherited text state, or nested content that native editing cannot verify. Use Visual text replacement.");
    if(all.some(({value})=>["TJ","'",String.fromCharCode(34)].includes(value)))throw new Error(unsupported);
    for(let i=0;i<all.length;i++){
      if(all[i].value!=="BT")continue;
      const end=all.findIndex(({value},index)=>index>i&&value==="ET");
      if(end<0)throw new Error(unsupported);
      const block=all.slice(i+1,end);
      if(block.some(({value})=>value==="BT"))throw new Error(unsupported);
      i=end;
      const shows=block.map(({value},index)=>({value,index})).filter(({value})=>["Tj","TJ","'",'"'].includes(value));
      for(const {value,index} of shows){
        const operand=block[index-1];
        if(value==="Tj" && operand && asciiString(operand.value)===wanted)equal++;
      }
      if(shows.length!==1||shows[0].value!=="Tj")continue;
      const show=shows[0].index, token=block[show-1];
      if(!token||asciiString(token.value)!==wanted)continue;
      const suffix=block.slice(show+1);
      if(suffix.some(({value})=>value!=="T*"))continue;
      const prefix=block.slice(0,show-1);
      if(prefix.some(({value})=>["Td","TD","T*","q","Q"].includes(value)))continue;
      const tf=prefix.findLastIndex(({value})=>value==="Tf");
      const tm=prefix.findLastIndex(({value})=>value==="Tm");
      if(tf<2||tm<6)continue;
      const matrix=prefix.slice(tm-6,tm).map(({value})=>Number(value));
      if(!matrix.every(Number.isFinite)||matrix[0]!==1||matrix[1]!==0||matrix[2]!==0||matrix[3]!==1)continue;
      const resource=prefix[tf-2].value;
      if(!/^\/[A-Za-z0-9_.+-]+$/.test(resource))continue;
      const font=page.node.Resources()?.lookupMaybe(PDFName.of("Font"),PDFDict)?.lookupMaybe(PDFName.of(resource.slice(1)),PDFDict);
      if(!font||font.has(PDFName.of("ToUnicode"))||font.has(PDFName.of("Widths"))||font.has(PDFName.of("FontDescriptor")))continue;
      const subtype=font.lookupMaybe(PDFName.of("Subtype"),PDFName)?.asString();
      const name=font.lookupMaybe(PDFName.of("BaseFont"),PDFName)?.asString().slice(1)??"";
      const encoding=font.get(PDFName.of("Encoding"));
      if(subtype!=="/Type1"||!baseFonts.has(name)||encoding&&encoding.toString()!=="/WinAnsiEncoding")continue;
      const size=Number(prefix[tf-1].value);
      if(!Number.isFinite(size)||size<=0)continue;
      matches.push({slot,raw,token,face:name as StandardFonts,size});
    }
  }
  if(equal!==1||matches.length!==1)throw new Error(unsupported);
  return {references,match:matches[0]};
}

export async function inspectNative(file:Blob,index:number,before:string,replacement?:string) {
  const pdf=await openOriginal(file);
  if(hasSignature(pdf)||pdf.catalog.has(PDFName.of("StructTreeRoot")))throw new Error("Native editing is unavailable for signed or tagged PDFs.");
  const page=pdf.getPages()[index];
  if(!page)throw new Error("The source page could not be found.");
  const {match}=findRun(page,before);
  if(replacement!==undefined)await requireWidth(before,replacement,match.face,match.size);
  return {font:match.face,size:match.size};
}

async function requireWidth(before:string,after:string,face:StandardFonts,size:number){
  if(!safeText.test(after)||!after.trim())throw new Error("Enter a non-empty replacement using printable ASCII characters.");
  const font=await (await PDFDocument.create()).embedFont(face);
  if(font.widthOfTextAtSize(after,size)>font.widthOfTextAtSize(before,size)+.01){
    throw new Error("The replacement is wider than the original run. Shorten it to protect surrounding content.");
  }
}

export async function changeNative(page:PDFPage,edits:readonly {before:string;after:string}[]){
  // Resolve all operands against the original page. A replacement may match another old value.
  const changes=new Map<number,{raw:string;replacements:{token:Token;hex:string}[]}>();
  let references:ReturnType<typeof findRun>["references"]=[];
  for(const {before,after} of edits){
    const result=findRun(page,before);
    references=result.references;
    const {match}=result;
    await requireWidth(before,after,match.face,match.size);
    const group=changes.get(match.slot)??{raw:match.raw,replacements:[]};
    if(group.replacements.some(({token})=>token.start===match.token.start))throw new Error("Two native edits target the same text operand.");
    group.replacements.push({token:match.token,hex:[...after].map((ch)=>ch.charCodeAt(0).toString(16).padStart(2,"0")).join("")});
    changes.set(match.slot,group);
  }
  const contents=page.doc.context.obj(references.map((item,index)=>{
    const group=changes.get(index);
    if(!group)return item instanceof PDFRef?item:page.doc.context.register(item);
    let rewritten=group.raw;
    for(const {token,hex} of group.replacements.sort((a,b)=>b.token.start-a.token.start)){
      rewritten=rewritten.slice(0,token.start)+"<"+hex+">"+rewritten.slice(token.end);
    }
    return page.doc.context.register(page.doc.context.flateStream(Uint8Array.from(rewritten,(ch)=>ch.charCodeAt(0))));
  }));
  page.node.set(PDFName.of("Contents"),contents);
}
