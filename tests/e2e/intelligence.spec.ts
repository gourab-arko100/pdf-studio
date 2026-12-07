import {expect,test,type Page} from "@playwright/test";
import {PDFArray,PDFDocument,PDFName,PDFRawStream,StandardFonts,decodePDFRawStream,degrees} from "pdf-lib";
import {readFile,writeFile} from "node:fs/promises";

async function scanned(page:Page,language:"eng"|"ben"|"mixed"){
  const base64=await page.evaluate(async(language)=>{
    const canvas=document.createElement("canvas");
    canvas.width=1160;canvas.height=480;
    const context=canvas.getContext("2d")!;
    context.fillStyle="#fff";context.fillRect(0,0,1160,480);
    context.fillStyle="#111";
    if(language!=="eng"){
      const response=await fetch("/studio-fonts/NotoSansBengali.ttf");
      const face=await new FontFace("FixtureBengali",await response.arrayBuffer()).load();
      document.fonts.add(face);
      context.font="76px FixtureBengali";
      context.fillText("বাংলা ভাষা",125,132);
      if(language==="ben")context.fillText("বাংলা বই",125,270);
    }
    if(language!=="ben"){
      context.font="bold 60px Arial";
      if(language==="eng")context.fillText("LOCAL DOCUMENT",120,135);
      context.fillText("INVOICE NUMBER 12345",120,275);
    }
    return canvas.toDataURL("image/png").split(",")[1];
  },language);
  const doc=await PDFDocument.create();
  const image=await doc.embedPng(Buffer.from(base64,"base64"));
  doc.addPage([580,240]).drawImage(image,{x:0,y:0,width:580,height:240});
  return Buffer.from(await doc.save());
}
async function vectorFixture(shared=false,repeated=false){
  const doc=await PDFDocument.create();
  const font=await doc.embedFont(StandardFonts.Courier);
  const page=doc.addPage([490,660]);
  page.setCropBox(15,20,455,600);
  page.drawText("ORIGINALTEXT",{x:55,y:470,size:23,font});
  page.drawText(repeated?"ORIGINALTEXT":"UNRELATEDMARKER",{x:60,y:360,size:23,font});
  if(shared){
    const second=doc.addPage([490,660]);
    second.node.set(PDFName.of("Contents"),page.node.get(PDFName.of("Contents"))!);
    second.node.set(PDFName.of("Resources"),page.node.get(PDFName.of("Resources"))!);
  }
  return Buffer.from(await doc.save());
}
async function open(page:Page,bytes:Buffer,name="input.pdf"){
  await page.getByLabel("Choose a PDF file").setInputFiles({name,mimeType:"application/pdf",buffer:bytes});
  await expect(page.getByRole("status").filter({hasText:/^Ready$/})).toBeVisible();
  await expect(page.getByRole("button",{name:"Organize pages",exact:true})).toBeEnabled();
  await page.getByRole("button",{name:"Fit to page",exact:true}).click();
}
async function download(page:Page,callback:()=>Promise<void>){
  const pending=page.waitForEvent("download");
  await callback();
  const result=await pending;
  return readFile((await result.path())!);
}
async function exportEdited(page:Page){
  await page.getByRole("button",{name:"Download edited PDF",exact:true}).click();
  return download(page,()=>page.getByRole("button",{name:"Export PDF",exact:true}).click());
}
async function expectText(page:Page,text:string,n=1){
  await expect(page.locator(`.pdfViewer [data-page-number="${n}"] .textLayer`)).toContainText(text,{timeout:15000});
}
async function findRun(page:Page,content:string){
  const target=page.locator('.pdfViewer [data-page-number="1"] .textLayer').getByText(content,{exact:true}).first();
  await expect(target).toBeVisible();
  const box=(await target.boundingBox())!;
  await page.mouse.click(box.x+box.width*.42,box.y+box.height*.55);
}
async function extract(page:Page,bytes:Buffer){
  return page.evaluate(async(data)=>{
    const library=(globalThis as typeof globalThis & {pdfjsLib:typeof import("pdfjs-dist")}).pdfjsLib;
    const job=library.getDocument({data:Uint8Array.from(data),standardFontDataUrl:"/pdf-engine/standard_fonts/"});
    try{
      const pdf=await job.promise;
      const output=[];
      for(let i=1;i<=pdf.numPages;i++){
        const page=await pdf.getPage(i);
        const text=await page.getTextContent();
        const ops=await page.getOperatorList();
        output.push({text:text.items.flatMap((item)=>"str" in item?[item.str]:[]).join(" "),
          images:ops.fnArray.filter((op)=>op===library.OPS.paintImageXObject).length,
          vectors:ops.fnArray.filter((op)=>op===library.OPS.constructPath).length,
          view:page.view,rotate:page.rotate});
      }
      return output;
    }finally{await job.destroy();}
  },[...bytes]);
}
function streams(page:ReturnType<PDFDocument["getPage"]>){
  const source=page.node.Contents();
  const items=source instanceof PDFArray?Array.from({length:source.size()},(_,i)=>source.lookup(i)):[source];
  return items.filter((item)=>item instanceof PDFRawStream).map((item)=>Buffer.from(decodePDFRawStream(item).decode()).toString("latin1")).join("\n");
}
const asHex=(text:string)=>Buffer.from(text).toString("hex").toUpperCase();
const ocrDialog=(page:Page)=>page.getByRole("dialog",{name:"Recognize text"});
async function activateOcr(page:Page,language:"eng"|"ben"|"eng+ben"){
  await page.getByLabel("Intelligent tools").selectOption("ocr");
  const dialog=ocrDialog(page);
  await dialog.getByLabel("OCR language").selectOption(language);
  await dialog.getByRole("button",{name:"Start OCR",exact:true}).click();
  return dialog;
}
test.use({viewport:{width:1350,height:950}});
test.beforeEach(async({page})=>{await page.goto("/");});

test("English OCR stays local, supports filtered search and creates a searchable image-preserving PDF",async({page},info)=>{
  test.setTimeout(90000);
  const bytes=await scanned(page,"eng");
  const external:string[]=[];
  const requests:string[]=[];
  page.on("request",(request)=>{const url=new URL(request.url());if(url.protocol.startsWith("http")){requests.push(url.pathname);if(url.hostname!=="127.0.0.1")external.push(url.href);}});
  await open(page,bytes,"scan.pdf");
  const dialog=await activateOcr(page,"eng");
  await expect(dialog.getByText(/Likely scanned page/)).toBeVisible();
  await expect(dialog.getByText(/INVOICE NUMBER 12345/)).toBeVisible({timeout:65000});
  await expect(dialog.getByText(/LOCAL DOCUMENT/)).toBeVisible();
  const local=await download(page,()=>dialog.getByRole("button",{name:"Download JSON"}).click());
  const exported=JSON.parse(local.toString());
  expect(exported.pages[0].regions[0].words.length).toBeGreaterThan(1);
  expect(exported.pages[0].regions[0].frame.width).toBeGreaterThan(50);
  expect(requests).toContain("/ocr-models/eng.traineddata.gz");
  expect(external).toEqual([]);
  await dialog.getByRole("button",{name:"Show regions"}).click();
  await dialog.getByRole("button",{name:"Make Searchable PDF"}).click();
  await expect(dialog.getByText(/Invisible text added/)).toBeVisible();
  await dialog.getByRole("button",{name:"Make Searchable PDF"}).click();
  await expect(dialog.getByText(/No eligible new text layer/)).toBeVisible();
  await dialog.getByRole("button",{name:"Close tool"}).click();
  await expect(page.locator(".ocr-word").first()).toBeVisible();
  await page.getByRole("button",{name:"Search document"}).click();
  await page.getByLabel("Search source").selectOption("ocr");
  await page.getByRole("textbox",{name:"Search text"}).fill("INVOICE");
  await expect(page.locator(".search-panel")).toContainText("1 of 1");
  await expect(page.locator(".ocr-focus")).toBeVisible();
  await page.getByRole("button",{name:"Close search"}).click();
  const pdf=await exportEdited(page);
  const result=await extract(page,pdf);
  expect(result[0].text).toContain("INVOICE NUMBER 12345");
  expect(result[0].text.match(/INVOICE NUMBER 12345/g)).toHaveLength(1);
  expect(result[0].images).toBe(1);
  expect(result[0].view).toEqual([0,0,580,240]);
  const original=await download(page,()=>page.getByRole("button",{name:"Download original PDF"}).click());
  expect(original).toEqual(bytes);
  await writeFile(info.outputPath("searchable.pdf"),pdf);
  await writeFile(info.outputPath("original-scan.pdf"),bytes);
  await open(page,pdf,"searchable.pdf");
  await page.getByRole("button",{name:"Search document"}).click();
  await page.getByRole("textbox",{name:"Search text"}).fill("INVOICE NUMBER");
  await expect(page.locator(".textLayer .highlight.selected").first()).toBeVisible();
});

test("Bengali and mixed-language OCR recognize known local fixtures and export transcription",async({page},info)=>{
  test.setTimeout(110000);
  await open(page,await scanned(page,"ben"),"bengali.pdf");
  const first=await activateOcr(page,"ben");
  await expect(first.getByText(/ভাষা/).first()).toBeVisible({timeout:60000});
  const firstText=await download(page,()=>first.getByRole("button",{name:"Download TXT"}).click());
  expect(firstText.toString()).toMatch(/ভাষা/);
  await first.getByRole("button",{name:"Close tool"}).click();
  const mixed=await scanned(page,"mixed");
  await open(page,mixed,"mixed.pdf");
  await expect(page.getByText("mixed.pdf",{exact:true})).toBeVisible();
  const second=await activateOcr(page,"eng+ben");
  await expect(second.getByText(/INVOICE NUMBER/)).toBeVisible({timeout:70000});
  const result=await download(page,()=>second.getByRole("button",{name:"Download TXT"}).click());
  expect(result.toString()).toContain("ভাষা");
  expect(result.toString()).toContain("12345");
  await writeFile(info.outputPath("ocr-transcripts.txt"),firstText.toString()+"\n"+result.toString());
});

test("OCR cancellation leaves a reusable tool and visual replacement uses an OCR region",async({page})=>{
  test.setTimeout(90000);
  await open(page,await scanned(page,"eng"));
  const dialog=await activateOcr(page,"eng");
  await dialog.getByRole("button",{name:"Cancel OCR"}).click();
  await expect(dialog.getByText(/Recognition cancelled/)).toBeVisible();
  await dialog.getByRole("button",{name:"Start OCR"}).click();
  await expect(dialog.getByText(/INVOICE NUMBER 12345/)).toBeVisible({timeout:65000});
  await dialog.getByRole("button",{name:"Visual replace"}).first().click();
  await expect(page.getByLabel("Replacement text")).toBeVisible();
  await page.getByLabel("Replacement text").fill("Edited OCR region");
  await page.getByLabel("Replacement text").press("Tab");
  expect((await extract(page,await exportEdited(page)))[0].text).toContain("Edited OCR region");
  await page.getByRole("button",{name:"Undo edit"}).click();
  await page.getByRole("button",{name:"Undo edit"}).click();
  await expect(page.locator('[data-edit-object="replace"]')).toHaveCount(0);
});

test("native editing rewrites one active stream and leaves a shared page and original bytes unchanged",async({page})=>{
  const bytes=await vectorFixture(true);
  await open(page,bytes);
  await expectText(page,"ORIGINALTEXT");
  await page.getByLabel("Document tools").selectOption("native");
  await findRun(page,"ORIGINALTEXT");
  const modal=page.getByRole("dialog",{name:"Edit original text"});
  await modal.getByLabel("Native replacement").fill("NEWCONTENT");
  await modal.getByRole("button",{name:"Apply native edit"}).click();
  await expect(modal).not.toBeVisible();
  const result=await exportEdited(page);
  await expectText(page,"NEWCONTENT");
  const pages=await extract(page,result);
  expect(pages[0].text).toContain("NEWCONTENT");
  expect(pages[0].text).toContain("UNRELATEDMARKER");
  expect(pages[0].text).not.toContain("ORIGINALTEXT");
  expect(pages[1].text).toContain("ORIGINALTEXT");
  const rewritten=await PDFDocument.load(result);
  const first=streams(rewritten.getPage(0)).toUpperCase();
  const second=streams(rewritten.getPage(1)).toUpperCase();
  expect(first).toContain(asHex("NEWCONTENT"));
  expect(first).not.toContain(asHex("ORIGINALTEXT"));
  expect(second).toContain(asHex("ORIGINALTEXT"));
  const original=await download(page,()=>page.getByRole("button",{name:"Download original PDF"}).click());
  expect(original).toEqual(bytes);
  await page.getByRole("button",{name:"Undo edit"}).click();
  await expectText(page,"ORIGINALTEXT");
});

test("ambiguous original text is explicitly rejected",async({page})=>{
  await open(page,await vectorFixture(false,true));
  await page.getByLabel("Document tools").selectOption("native");
  await findRun(page,"ORIGINALTEXT");
  const modal=page.getByRole("dialog",{name:"Edit original text"});
  await expect(modal.getByRole("alert")).toContainText("unique");
  await expect(modal.getByRole("button",{name:"Apply native edit"})).toBeDisabled();
});

test("Bengali vector outlines shape conjuncts and combining marks across lines on a rotated page",async({page},info)=>{
  const base=await PDFDocument.load(await vectorFixture());
  base.getPage(0).setRotation(degrees(90));
  await open(page,Buffer.from(await base.save()));
  await page.getByRole("button",{name:"Add text",exact:true}).click();
  const layer=page.locator('[data-edit-page="1"]');
  const box=(await layer.boundingBox())!;
  await page.mouse.click(box.x+box.width*.24,box.y+box.height*.34);
  await page.getByLabel("Font family").selectOption("Bengali");
  await page.getByLabel("Text",{exact:true}).fill("স্বাস্থ্য বাংলা ১২৩ PDF\nশিক্ষা ও ভাষা");
  await page.getByLabel("Text",{exact:true}).press("Tab");
  const path=layer.locator('path[data-shaped="bengali"]');
  await expect(path).toHaveAttribute("d",/Q/,{timeout:16000});
  expect((await path.getAttribute("d"))!.length).toBeGreaterThan(1200);
  await expect(page.getByText(/Bengali exports as shaped vector outlines/)).toBeVisible();
  const output=await exportEdited(page);
  const [render]=await extract(page,output);
  expect(render.rotate).toBe(90);
  expect(render.vectors).toBeGreaterThan(0);
  expect(render.images).toBe(0);
  expect(render.text).toContain("UNRELATEDMARKER");
  await writeFile(info.outputPath("bengali-outlines.pdf"),output);
});

test("recovery is opt-in, survives reopening, and deletes saved assets",async({page})=>{
  await open(page,await vectorFixture(),"recovery.pdf");
  await page.getByRole("button",{name:"Add text",exact:true}).click();
  const layer=page.locator('[data-edit-page="1"]');
  const box=(await layer.boundingBox())!;
  await page.mouse.click(box.x+box.width*.2,box.y+box.height*.29);
  const text=page.getByLabel("Text",{exact:true});
  await text.fill("PERSISTED EDIT");
  await text.press("Tab");
  await page.getByLabel("Intelligent tools").selectOption("sessions");
  const manager=page.getByRole("dialog",{name:"Local sessions"});
  await expect(manager.getByText("No saved sessions.")).toBeVisible();
  const save=manager.getByRole("button",{name:"Save session"});
  await expect(save).toBeDisabled();
  await manager.getByLabel("Session name").fill("Recovery fixture");
  await manager.getByRole("checkbox",{name:"Save this editing session on this device"}).check();
  await save.click();
  await expect(manager.getByText("Session saved on this device.")).toBeVisible();
  await manager.getByRole("button",{name:"Close manager"}).click();
  page.once("dialog",(dialog)=>dialog.accept());
  await page.getByRole("button",{name:"Close document"}).click();
  await page.getByLabel("Intelligent tools").selectOption("sessions");
  await manager.getByRole("button",{name:"Resume"}).click();
  await expect(page.locator('[data-edit-object="text"]')).toContainText("PERSISTED EDIT",{timeout:15000});
  await page.getByLabel("Intelligent tools").selectOption("sessions");
  page.once("dialog",(dialog)=>dialog.accept());
  await manager.getByRole("button",{name:"Delete",exact:true}).click();
  await expect(manager.getByText("No saved sessions.")).toBeVisible();
});

test("quota failure leaves the active document available",async({page})=>{
  await open(page,await vectorFixture());
  await page.evaluate(()=>{
    IDBObjectStore.prototype.put=function(){throw new DOMException("Fixture quota reached","QuotaExceededError");};
  });
  await page.getByLabel("Intelligent tools").selectOption("sessions");
  const manager=page.getByRole("dialog",{name:"Local sessions"});
  await manager.getByRole("checkbox",{name:"Save this editing session on this device"}).check();
  await manager.getByRole("button",{name:"Save session"}).click();
  await expect(manager.getByRole("alert")).toContainText("Browser storage is full");
  await manager.getByRole("button",{name:"Close manager"}).click();
  await expectText(page,"ORIGINALTEXT");
});

