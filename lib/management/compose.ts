import { degrees, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, type PDFPage } from "pdf-lib";
import { normalizeRotation, type PagePlan, type SourceInfo } from "./pages";

export async function openOriginal(file: Blob) {
  try { return await PDFDocument.load(await file.arrayBuffer(), {updateMetadata:false}); }
  catch (cause) {
    if (cause instanceof Error && /is encrypted/i.test(cause.message)) {
      throw new Error("This encrypted PDF is available for viewing only. Editing and edited export are disabled.");
    }
    throw new Error("This PDF could not be prepared for reliable editing. You can still view or download the original.");
  }
}

function annotations(page:PDFPage) {
  const list=page.node.Annots();
  return list ? Array.from({length:list.size()},(_,i)=>list.lookupMaybe(i,PDFDict)).filter((value)=>!!value) : [];
}
const name = (dict:PDFDict,key:string)=>dict.lookupMaybe(PDFName.of(key),PDFName)?.asString() ?? "";
const present=(dict:PDFDict,key:string)=>dict.has(PDFName.of(key));

export function hasSignature(pdf:PDFDocument) {
  return pdf.context.enumerateIndirectObjects().some(([,object])=>object instanceof PDFDict && present(object,"ByteRange"));
}

export function describeSource(pdf:PDFDocument):SourceInfo {
  const pages=pdf.getPages().map((page)=> {
    const marks=annotations(page);
    const possibleLinks=marks.some((mark)=>name(mark,"Subtype")==="/Link");
    return {
      reference:`${page.ref.objectNumber}:${page.ref.generationNumber}`,media:page.getMediaBox(),crop:page.getCropBox(),
      rotation:normalizeRotation(page.getRotation().angle),userUnit:Number(page.node.get(PDFName.of("UserUnit"))?.toString()??1)||1,
      widget:marks.some((mark)=>name(mark,"Subtype")==="/Widget"),
      annotations:marks.map((mark)=>name(mark,"Subtype")||"/Unknown").concat(possibleLinks?["link"]:[]),
    };
  });
  const form=pdf.catalog.lookupMaybe(PDFName.of("AcroForm"),PDFDict);
  const named=pdf.catalog.lookupMaybe(PDFName.of("Names"),PDFDict);
  const restriction=form?.has(PDFName.of("XFA")) || !!form?.lookupMaybe(PDFName.of("Fields"),PDFArray)?.size() || pages.some((page)=>page.widget) ? "interactive form widgets or XFA" :
    hasSignature(pdf) ? "digital signatures" :
    ["Outlines","Dests","StructTreeRoot","Threads"].some((key)=>present(pdf.catalog,key)) || (named && ["Dests","EmbeddedFiles","JavaScript"].some((key)=>present(named,key))) ||
    pages.some((page)=>page.annotations.includes("link")) ? "bookmarks, links, named destinations, or tagged structure" :
    pages.some((page)=>page.annotations.some((type)=>!["/Text","/Popup","/Highlight","/Underline","/StrikeOut","/Ink","/Square","/Circle","/Line","/FreeText","/Stamp","/Squiggly","/Polygon","/PolyLine","/Caret"].includes(type))) ?
    "unsupported native annotations" : "";
  return {pages,restriction};
}

function pinInheritedBoxes(page:PDFPage) {
  const m=page.getMediaBox(), c=page.getCropBox();
  const bleed=page.getBleedBox(), trim=page.getTrimBox(), art=page.getArtBox();
  // Page-tree ancestors can change during rearrangement. Keep their effective inherited values.
  page.node.normalize();
  page.setMediaBox(m.x,m.y,m.width,m.height);
  page.setCropBox(c.x,c.y,c.width,c.height);
  page.setBleedBox(bleed.x,bleed.y,bleed.width,bleed.height);
  page.setTrimBox(trim.x,trim.y,trim.width,trim.height);
  page.setArtBox(art.x,art.y,art.width,art.height);
}

export async function composePages(pdf:PDFDocument, plan:PagePlan, progress:(message:string)=>void) {
  if (!plan.pages.length) throw new Error("Keep at least one page in the PDF.");
  const original=pdf.getPages();
  const primary=plan.pages.filter((page)=>page.sourceId===plan.mainId);
  const changesSet=primary.length!==original.length||new Set(primary.map(({sourceIndex})=>sourceIndex)).size!==original.length
    || primary.length!==plan.pages.length;
  const restriction=changesSet?describeSource(pdf).restriction:"";
  if (restriction) throw new Error(`Page insertion, deletion, duplication and extraction are restricted for a PDF containing ${restriction}.`);
  const rebuilt = new Set(primary.map(({sourceIndex})=>sourceIndex)).size < original.length;
  const destination=rebuilt?await PDFDocument.create({updateMetadata:false}):pdf;
  if(rebuilt){
    const info=pdf.context.lookupMaybe(pdf.context.trailerInfo.Info,PDFDict);
    if(info){
      const outputInfo=destination.context.obj({});
      for(const key of ["Title","Author","Subject","Keywords","Creator","Producer","CreationDate","ModDate"]) {
        const value=info.lookup(PDFName.of(key));
        if(value instanceof PDFString||value instanceof PDFHexString)outputInfo.set(PDFName.of(key),value.clone());
      }
      destination.context.trailerInfo.Info=destination.context.register(outputInfo);
    }
  }
  const donors=new Map<string,PDFDocument>();
  const used=new Set<number>();
  const output:PDFPage[]=[];
  for(const [index,entry] of plan.pages.entries()){
    if(index%16===0)progress(`Preparing page ${index+1} of ${plan.pages.length}…`);
    let page:PDFPage;
    if (entry.sourceId==="blank") {
      page=destination.addPage([entry.media.width,entry.media.height]);
    } else if (entry.sourceId===plan.mainId) {
      if(!original[entry.sourceIndex])throw new Error("A source page could not be found.");
      if(rebuilt||used.has(entry.sourceIndex)) page=await copyPage(destination,pdf,entry.sourceIndex);
      else {page=original[entry.sourceIndex];used.add(entry.sourceIndex);}
    } else {
      if(!entry.source)throw new Error("An imported source PDF is missing.");
      let donor=donors.get(entry.sourceId);
      if(!donor){
        donor=await openOriginal(entry.source);
        const reason=describeSource(donor).restriction;
        if(reason)throw new Error(`“${entry.source.name}” cannot be imported because it contains ${reason}.`);
        donors.set(entry.sourceId,donor);
      }
      page=await copyPage(destination,donor,entry.sourceIndex);
    }
    pinInheritedBoxes(page);
    const {x,y,width,height}=entry.crop;
    page.setCropBox(x,y,width,height);
    page.setRotation(degrees(normalizeRotation(entry.rotation)));
    for(const annotation of annotations(page)) if(present(annotation,"P")) annotation.set(PDFName.of("P"),page.ref);
    output.push(page);
  }
  const orderChanged=output.length!==original.length || output.some((page,index)=>page!==original[index]);
  if(orderChanged){
    // PDFPageTree removes empty branches. Reinsert retained page references under the same catalog.
    for(let index=destination.getPageCount()-1;index>=0;index--)destination.removePage(index);
    for(const page of output) destination.addPage(page);
  }
  return {pdf:destination,pages:output};
}

async function copyPage(destination:PDFDocument, source:PDFDocument, index:number) {
  const original=source.getPages()[index];
  if (!original) throw new Error("An imported source page could not be found.");
  // A native annotation's page back-reference must not copy the donor's page graph.
  const key=PDFName.of("P");
  const pointers=annotations(original).map((dict)=>({dict,value:dict.get(key)}));
  for(const {dict} of pointers)dict.delete(key);
  try {
    const [page]=await destination.copyPages(source,[index]);
    for(const annotation of annotations(page))annotation.set(key,page.ref);
    return page;
  } finally {
    for(const {dict,value} of pointers)if(value)dict.set(key,value);
  }
}

export async function optimizePdf(file:Blob) {
  const pdf=await openOriginal(file);
  if(hasSignature(pdf)){
    throw new Error("Optimization would invalidate digital signatures. Keep the original signed file.");
  }
  return pdf.save({useObjectStreams:true,addDefaultPage:false,updateFieldAppearances:false});
}

