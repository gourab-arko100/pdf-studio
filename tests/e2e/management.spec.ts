import { expect,test,type Page } from "@playwright/test";
import { PDFDocument,StandardFonts,degrees,rgb } from "pdf-lib";
import { unzipSync } from "fflate";
import { readFile,writeFile } from "node:fs/promises";

async function fixture(labels:string[],form=false){
  const pdf=await PDFDocument.create();
  const font=await pdf.embedFont(StandardFonts.Helvetica);
  for(const [index,label] of labels.entries()){
    const page=pdf.addPage(index%2?[630,510]:[475,630]);
    page.setCropBox(17,26,index%2?575:430,index%2?452:570);
    if(index%2)page.setRotation(degrees(index===3?270:90));
    page.drawText(label,{x:75,y:345,size:23,font});
    page.drawRectangle({x:55,y:95,width:50,height:35,color:rgb(.15,.38,.75)});
  }
  if(form){
    const fields=pdf.getForm(),field=fields.createTextField("Persistent name");
    field.setText("Keep field value");
    field.addToPage(pdf.getPage(0),{x:80,y:185,width:172,height:27});
  }
  return Buffer.from(await pdf.save());
}

async function open(page:Page,bytes:Buffer,name="working.pdf"){
  await page.getByLabel("Choose a PDF file").setInputFiles({name,mimeType:"application/pdf",buffer:bytes});
  await expect(page.getByRole("status").filter({hasText:/^Ready$/})).toBeVisible();
  await expect(page.getByRole("button",{name:"Organize pages",exact:true})).toBeEnabled();
}
const organizer=(page:Page)=>page.getByRole("dialog",{name:"Organize PDF"});
async function organize(page:Page){
  await page.getByRole("button",{name:"Organize pages",exact:true}).click();
  await expect(organizer(page)).toBeVisible();
}
async function pageSelection(page:Page,n:number,modifiers?:("Shift"|"Control"|"Meta")[]){
  await organizer(page).getByRole("button",{name:`Select page ${n}`,exact:true}).click({modifiers});
}
async function stabilized(page:Page){
  await expect(page.getByText("Updating page preview…",{exact:true})).toHaveCount(0,{timeout:20000});
  await expect(page.getByText("Page preview unavailable.",{exact:false})).toHaveCount(0);
}
async function navigate(page:Page,n:number){
  await page.getByRole("textbox",{name:"Page number"}).fill(String(n));
  await page.getByRole("textbox",{name:"Page number"}).press("Enter");
  await page.getByRole("button",{name:"Fit to page",exact:true}).click();
}
const overlay=(page:Page,n:number)=>page.locator(`[data-edit-page="${n}"]`);
async function place(page:Page,n:number,x=.26,y=.31){
  await expect(overlay(page,n)).toBeVisible();
  const box=(await overlay(page,n).boundingBox())!;
  await page.mouse.click(box.x+box.width*x,box.y+box.height*y);
}
async function text(page:Page,label:string,value:string){
  const input=page.getByLabel(label,{exact:true});
  await input.fill(value);await input.press("Tab");
}
async function exportEdited(page:Page){
  await page.getByRole("button",{name:"Download edited PDF",exact:true}).click();
  const download=page.waitForEvent("download");
  await page.getByRole("button",{name:"Export PDF",exact:true}).click();
  const result=await download;
  return readFile((await result.path())!);
}
async function readPages(page:Page,bytes:Buffer){
  return page.evaluate(async(input)=>{
    const engine=(globalThis as typeof globalThis & {pdfjsLib:typeof import("pdfjs-dist")}).pdfjsLib;
    const task=engine.getDocument({data:Uint8Array.from(input),standardFontDataUrl:"/pdf-engine/standard_fonts/",isEvalSupported:false});
    try{
      const pdf=await task.promise;
      const result=[];
      for(let n=1;n<=pdf.numPages;n++){
        const current=await pdf.getPage(n);
        const {items}=await current.getTextContent();
        const marks=await current.getAnnotations();
        const operators=await current.getOperatorList();
        const viewport=current.getViewport({scale:1});
        const edited=items.find((item)=>"str" in item && item.str==="Bravo independent copy");
        const baseline=edited&&"transform" in edited?viewport.convertToViewportPoint(edited.transform[4],edited.transform[5]).map((value,index)=>value/(index?viewport.height:viewport.width)):null;
        result.push({baseline,text:items.flatMap((item)=>"str" in item?[item.str]:[]).join(" "),note:marks.map((entry)=>entry.contentsObj?.str).filter(Boolean),
          widget:marks.map((entry)=>entry.fieldValue).filter(Boolean),
          images:operators.fnArray.filter((op)=>op===engine.OPS.paintImageXObject||op===engine.OPS.paintInlineImageXObject).length,
          rotation:current.rotate,box:current.view});
      }
      return result;
    }finally{await task.destroy();}
  },[...bytes]);
}
function openUtility(page:Page,kind:string,label:string){
  return page.getByLabel("PDF management tools").selectOption(kind).then(()=>page.getByRole("dialog",{name:label}));
}
async function downloadFile(page:Page,button:ReturnType<Page["getByRole"]>){
  const pending=page.waitForEvent("download");await button.click();
  const download=await pending;return {name:download.suggestedFilename(),data:await readFile((await download.path())!)};
}

test.use({viewport:{width:1350,height:950}});
test.beforeEach(async({page})=>{await page.goto("/");});

test("stable page edits survive reorder, duplication, rotation, deletion, and undo",async({page},info)=>{
  const viewerErrors:string[]=[];
  page.on("console",(message)=>{if(message.type()==="error"&&message.text().includes("Unable to initialize viewer"))viewerErrors.push(message.text());});
  const original=await fixture(["ORIGINAL ALPHA","ORIGINAL BRAVO","ORIGINAL CHARLIE","ORIGINAL DELTA"]);
  await open(page,original);
  await navigate(page,2);
  await page.getByRole("button",{name:"Add text",exact:true}).click();
  await place(page,2);
  await text(page,"Text","Bravo editable");
  await page.getByLabel("Document tools").selectOption("signature");
  await page.getByLabel("Source").selectOption("text");
  await page.getByLabel("Name",{exact:true}).fill("Bravo Signature");
  await page.getByRole("button",{name:"Place signature"}).click();
  await place(page,2,.25,.51);
  await navigate(page,3);
  await page.getByLabel("Document tools").selectOption("note");
  await place(page,3,.37,.38);
  await text(page,"Note text","Charlie retained note");
  await navigate(page,4);
  const sample=page.locator('.pdfViewer [data-page-number="4"] .textLayer').getByText("ORIGINAL DELTA",{exact:true}).first();
  await expect(sample).toBeVisible();
  await sample.evaluate((element)=>{
    const range=document.createRange();range.selectNodeContents(element);
    window.getSelection()?.removeAllRanges();window.getSelection()?.addRange(range);
  });
  await page.getByLabel("Markup tools").selectOption("highlight");
  await expect(overlay(page,4).locator('[data-edit-object="highlight"]')).toHaveCount(1);
  await navigate(page,1);
  const payload=await page.evaluate(()=>{
    const c=document.createElement("canvas");c.width=64;c.height=50;
    const ctx=c.getContext("2d")!;ctx.fillStyle="#ee3300";ctx.fillRect(4,4,40,35);
    return c.toDataURL().split(",")[1];
  });
  const chooser=page.waitForEvent("filechooser");
  await page.getByRole("button",{name:"Add image",exact:true}).click();
  await (await chooser).setFiles({name:"alpha.png",mimeType:"image/png",buffer:Buffer.from(payload,"base64")});
  await expect(page.getByText("Click a page to place the image.")).toBeVisible();
  await place(page,1,.30,.55);

  await organize(page);
  await pageSelection(page,2);
  await organizer(page).getByRole("button",{name:"Move to start"}).click();
  await stabilized(page);
  await pageSelection(page,1);
  await organizer(page).getByRole("button",{name:"Duplicate after each"}).click();
  await stabilized(page);
  await organizer(page).getByRole("button",{name:"Rotate clockwise",exact:true}).click();
  await stabilized(page);
  await pageSelection(page,4);
  await organizer(page).getByRole("button",{name:"Delete selected"}).click();
  await expect(organizer(page).locator(".page-tile")).toHaveCount(4);
  await stabilized(page);
  await organizer(page).getByRole("button",{name:"Undo page or edit"}).click();
  await expect(organizer(page).locator(".page-tile")).toHaveCount(5);
  await stabilized(page);
  await organizer(page).getByRole("button",{name:"Back to editor"}).click();
  await navigate(page,2);
  await page.getByRole("button",{name:"Select objects",exact:true}).click();
  await overlay(page,2).locator('[data-edit-object="text"] .object-hit').click();
  await text(page,"Text","Bravo independent copy");
  const expectedBaseline=await overlay(page,2).locator('[data-edit-object="text"] text').evaluate((element)=>{
    const label=element as SVGTextElement;
    const root=label.ownerSVGElement!;
    const group=label.closest<SVGGElement>("[data-edit-object]")!;
    const transform=group.transform.baseVal.getItem(0).matrix;
    const x=Number(label.getAttribute("x")),y=Number(label.getAttribute("y"));
    const point={x:transform.a*x+transform.c*y+transform.e,y:transform.b*x+transform.d*y+transform.f};
    return [point.x/root.viewBox.baseVal.width,point.y/root.viewBox.baseVal.height];
  });
  const first=await downloadFile(page,page.getByRole("button",{name:"Download original PDF"}));
  expect(first.data).toEqual(original);
  const result=await exportEdited(page);
  await writeFile(info.outputPath("managed-edits.pdf"),result);
  const pages=await readPages(page,result);
  expect(pages.map((p)=>p.text.match(/ORIGINAL [A-Z]+/)?.[0])).toEqual([
    "ORIGINAL BRAVO","ORIGINAL BRAVO","ORIGINAL ALPHA","ORIGINAL CHARLIE","ORIGINAL DELTA",
  ]);
  expect(pages[0].text).toContain("Bravo editable");
  expect(pages[1].text).toContain("Bravo independent copy");
  expect(pages[0].text).toContain("Bravo Signature");
  expect(pages[1].text).toContain("Bravo Signature");
  expect(pages[0].rotation).toBe(90);
  expect(pages[1].rotation).toBe(180);
  expect(pages[1].baseline).not.toBeNull();
  expect(Math.abs(pages[1].baseline![0]-expectedBaseline[0])).toBeLessThan(.02);
  expect(Math.abs(pages[1].baseline![1]-expectedBaseline[1])).toBeLessThan(.02);
  expect(pages[2].images).toBe(1);
  expect(pages[3].note).toContain("Charlie retained note");
  expect(pages[4].rotation).toBe(270);
  expect(viewerErrors).toEqual([]);
});

test("blank insertion, rotated crop, imported content and fixed numbering export in order",async({page})=>{
  await open(page,await fixture(["SOURCE A","SOURCE B"]));
  await organize(page);
  await organizer(page).getByRole("button",{name:"Insert blank"}).click();
  await organizer(page).getByLabel("Placement").selectOption("start");
  await organizer(page).getByRole("button",{name:"Add blank page"}).click();
  await stabilized(page);
  await pageSelection(page,3);
  await organizer(page).getByRole("button",{name:"Crop pages"}).click();
  await organizer(page).getByLabel("Left margin").fill("25");
  await organizer(page).getByLabel("Top margin").fill("17");
  await organizer(page).getByRole("button",{name:"Apply crop"}).click();
  await stabilized(page);
  await organizer(page).getByRole("button",{name:"Import PDF pages"}).click();
  await organizer(page).getByLabel("Source PDF").setInputFiles({name:"imported.pdf",mimeType:"application/pdf",buffer:await fixture(["DONOR A","DONOR B"])});
  await organizer(page).getByLabel("Import range").fill("2");
  await organizer(page).getByLabel("Placement").selectOption("end");
  await organizer(page).getByRole("button",{name:"Insert source pages"}).click();
  await stabilized(page);
  await organizer(page).getByRole("button",{name:"Page numbers",exact:true}).click();
  await organizer(page).getByLabel("Apply to").selectOption("all");
  await organizer(page).getByLabel("Start number").fill("7");
  await organizer(page).getByLabel("Number format").selectOption("page");
  await organizer(page).getByRole("button",{name:"Apply numbers"}).click();
  await organizer(page).getByRole("button",{name:"Back to editor"}).click();
  const result=await exportEdited(page), pages=await readPages(page,result);
  expect(pages).toHaveLength(4);
  expect(pages[0].text).toBe("Page 7");
  expect(pages[1].text).toContain("SOURCE A");
  expect(pages[2].box).toEqual([34,51,592,478]);
  expect(pages[2].text).toContain("Page 9");
  expect(pages[3].text).toContain("DONOR B");
  expect(pages[3].text).toContain("Page 10");
});

test("forms reject destructive page changes but survive reordering and export",async({page})=>{
  await open(page,await fixture(["FORM SOURCE","PAGE TWO"],true));
  await organize(page);
  await expect(organizer(page).getByRole("button",{name:"Duplicate at end"})).toBeDisabled();
  await expect(organizer(page).getByRole("button",{name:"Delete selected"})).toBeDisabled();
  await pageSelection(page,2);
  await organizer(page).getByRole("button",{name:"Move to start"}).click();
  await stabilized(page);
  await organizer(page).getByRole("button",{name:"Back to editor"}).click();
  const result=await exportEdited(page);
  const pdf=await PDFDocument.load(result);
  expect(pdf.getForm().getTextField("Persistent name").getText()).toBe("Keep field value");
  const pages=await readPages(page,result);
  expect(pages[0].text).toContain("PAGE TWO");
  expect(pages[1].widget).toContain("Keep field value");
});

test("merge, extraction, and split ZIP retain identifiable content and reject bad ranges",async({page})=>{
  const main=await fixture(["ONE","TWO","THREE"]);
  await open(page,main);
  const merge=await openUtility(page,"merge","Merge PDF");
  await merge.locator('input[type="file"]').setInputFiles([
    {name:"first.pdf",mimeType:"application/pdf",buffer:await fixture(["DOC FIRST","DOC SECOND"])},
    {name:"second.pdf",mimeType:"application/pdf",buffer:await fixture(["DOC THIRD"])},
    {name:"broken.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.7\ninvalid")},
    {name:"form.pdf",mimeType:"application/pdf",buffer:await fixture(["FORM CONFLICT"],true)},
    {name:"locked.pdf",mimeType:"application/pdf",buffer:await readFile("tests/fixtures/password.pdf")},
  ]);
  await expect(merge.getByRole("button",{name:"Create merged PDF"})).toBeEnabled();
  await expect(merge.getByText(/broken.pdf:/)).toBeVisible();
  await expect(merge.getByText(/form.pdf:.*form widgets/)).toBeVisible();
  await expect(merge.getByText(/locked.pdf:.*encrypted PDF/)).toBeVisible();
  await merge.getByRole("button",{name:"Move second.pdf earlier"}).click();
  await merge.getByRole("button",{name:"Create merged PDF"}).click();
  const merged=await downloadFile(page,merge.getByRole("button",{name:"Download merged.pdf"}));
  const mixed=await readPages(page,merged.data);
  expect(mixed.map((item)=>item.text)).toEqual(["DOC THIRD","DOC FIRST","DOC SECOND"]);
  await merge.getByRole("button",{name:"Close tool"}).click();

  await organize(page);
  await pageSelection(page,1);
  await pageSelection(page,3,["Control"]);
  await organizer(page).getByRole("button",{name:"Extract pages"}).click();
  await organizer(page).getByRole("button",{name:"Prepare extraction"}).click();
  const extracted=await downloadFile(page,organizer(page).getByRole("button",{name:"working-extracted.pdf"}));
  expect((await readPages(page,extracted.data)).map((item)=>item.text)).toEqual(["ONE","THREE"]);
  await organizer(page).getByRole("button",{name:"Back to editor"}).click();

  const split=await openUtility(page,"split","Split PDF");
  await split.getByLabel("Split mode").selectOption("ranges");
  await split.getByLabel("Page ranges").fill("1-2, 2-3");
  await split.getByRole("button",{name:"Split PDF",exact:true}).click();
  await expect(split.getByText(/appears more than once/)).toBeVisible();
  await split.getByLabel("Page ranges").fill("1-2, 3");
  await split.getByRole("button",{name:"Split PDF",exact:true}).click();
  const zipped=await downloadFile(page,split.getByRole("button",{name:"Download ZIP"}));
  const parts=Object.values(unzipSync(zipped.data));
  expect(parts).toHaveLength(2);
  expect((await readPages(page,Buffer.from(parts[0]))).map((item)=>item.text)).toEqual(["ONE","TWO"]);
  expect((await readPages(page,Buffer.from(parts[1]))).map((item)=>item.text)).toEqual(["THREE"]);
});

test("image conversion, DPI rendering, and compression report real output",async({page})=>{
  const start=await fixture(["VECTOR SOURCE","PAGE TWO"]);
  await open(page,start);
  const images=await openUtility(page,"image-pdf","Image to PDF");
  const png=await page.evaluate(()=>{
    const canvas=document.createElement("canvas");canvas.width=123;canvas.height=77;
    const context=canvas.getContext("2d")!;context.fillStyle="#236477";context.fillRect(0,0,65,77);
    return canvas.toDataURL().split(",")[1];
  });
  await images.locator('input[type="file"]').setInputFiles({name:"asset.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
  await images.getByRole("button",{name:"Convert",exact:true}).click();
  const pdfBytes=await downloadFile(page,images.getByRole("button",{name:"Download PDF-Studio.pdf"}));
  const converted=await PDFDocument.load(pdfBytes.data);
  expect(converted.getPage(0).getSize()).toEqual({width:123,height:77});
  expect((await readPages(page,pdfBytes.data))[0].images).toBe(1);
  await images.getByRole("button",{name:"Close tool"}).click();

  const exportImage=await openUtility(page,"pdf-image","PDF to Image");
  await exportImage.getByLabel("DPI").fill("72");
  await exportImage.getByRole("button",{name:"Convert",exact:true}).click();
  const rendered=await downloadFile(page,exportImage.getByRole("button",{name:"Download working-pages-page-1.png"}));
  expect(rendered.data.readUInt32BE(16)).toBe(430);
  expect(rendered.data.readUInt32BE(20)).toBe(570);
  await exportImage.getByRole("button",{name:"Close tool"}).click();

  const compress=await openUtility(page,"compress","Compress PDF");
  await compress.getByRole("button",{name:"Compress PDF",exact:true}).click();
  await expect(compress.getByText(/% reduction/)).toBeVisible();
  const optimized=await downloadFile(page,compress.getByRole("button",{name:/Download working-(compressed|original)\.pdf/}));
  expect(optimized.data.length).toBeLessThanOrEqual(start.length);
  expect((await readPages(page,optimized.data))[0].text).toContain("VECTOR SOURCE");
});


test("dragging a selected range moves it together and updates exported page order",async({page})=>{
  await open(page,await fixture(["DRAG A","DRAG B","DRAG C","DRAG D"]));
  await organize(page);
  await pageSelection(page,2);
  await pageSelection(page,3,["Shift"]);
  const target=organizer(page).getByRole("button",{name:"Select page 4"});
  const box=(await target.boundingBox())!;
  await organizer(page).getByRole("button",{name:"Select page 2"}).dragTo(target,{
    targetPosition:{x:box.width*.86,y:box.height*.5},
  });
  await stabilized(page);
  await organizer(page).getByRole("button",{name:"Back to editor"}).click();
  const pages=await readPages(page,await exportEdited(page));
  expect(pages.map((entry)=>entry.text)).toEqual(["DRAG A","DRAG D","DRAG B","DRAG C"]);
});

test("mobile organizer renders nearby thumbnails and protects the final page",async({page})=>{
  await page.setViewportSize({width:365,height:780});
  const pdf=await PDFDocument.create();
  for(let i=0;i<175;i++)pdf.addPage([300,400]);
  await open(page,Buffer.from(await pdf.save()),"large.pdf");
  await organize(page);
  await expect(organizer(page).locator(".page-tile")).toHaveCount(175);
  expect(await organizer(page).locator("canvas").evaluateAll((nodes)=>nodes.filter((node)=>(node as HTMLCanvasElement).width>1).length)).toBeLessThan(50);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(365);
  await organizer(page).getByRole("button",{name:"Select all",exact:true}).click();
  await organizer(page).getByRole("button",{name:"Delete selected",exact:true}).click();
  await expect(organizer(page).getByRole("alert")).toContainText("Keep at least one page");
  await expect(organizer(page).locator(".page-tile")).toHaveCount(175);
});

test("object streams retain text and consented raster compression flattens explicitly",async({page},info)=>{
  const original=await PDFDocument.load(await fixture(["SEARCHABLE OPTIMIZATION","ANOTHER PAGE"]));
  const uncompressed=Buffer.from(await original.save({useObjectStreams:false}));
  await open(page,uncompressed);
  const structure=await openUtility(page,"compress","Compress PDF");
  await structure.getByRole("button",{name:"Compress PDF",exact:true}).click();
  const compact=await downloadFile(page,structure.getByRole("button",{name:"Download working-compressed.pdf"}));
  expect(compact.data.length).toBeLessThan(uncompressed.length);
  expect((await readPages(page,compact.data))[0].text).toContain("SEARCHABLE OPTIMIZATION");
  await structure.getByRole("button",{name:"Close tool"}).click();
  const encoded=await page.evaluate(()=>{
    const source=document.createElement("canvas");source.width=900;source.height=750;
    const ctx=source.getContext("2d")!, image=ctx.createImageData(source.width,source.height);
    let seed=216155;
    for(let i=0;i<image.data.length;i+=4){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      image.data[i]=seed>>>24;
      image.data[i+1]=seed>>>16&255;
      image.data[i+2]=seed>>>8&255;
      image.data[i+3]=255;
    }
    ctx.putImageData(image,0,0);
    return source.toDataURL().split(",")[1];
  });
  const photo=await PDFDocument.create();
  const bitmap=await photo.embedPng(Buffer.from(encoded,"base64"));
  const sheet=photo.addPage([900,750]);
  sheet.drawImage(bitmap,{x:0,y:0,width:900,height:750});
  sheet.drawText("RASTER CONSENT",{x:30,y:670,size:22});
  const raw=Buffer.from(await photo.save());
  await open(page,raw,"photo.pdf");
  await expect(page.locator(".textLayer").first()).toContainText("RASTER CONSENT");
  await expect(page.getByRole("button",{name:"Organize pages",exact:true})).toBeEnabled();
  const raster=await openUtility(page,"compress","Compress PDF");
  await raster.getByRole("combobox",{name:"Method",exact:true}).selectOption("raster");
  await raster.getByLabel("Quality preset").selectOption("maximum");
  const action=raster.getByRole("button",{name:"Compress PDF",exact:true});
  await expect(action).toBeDisabled();
  await raster.getByRole("checkbox",{name:/I understand raster output/}).check();
  await action.click();
  const result=await downloadFile(page,raster.getByRole("button",{name:"Download photo-compressed.pdf"}));
  expect(result.data.length).toBeLessThan(raw.length);
  const [rasterized]=await readPages(page,result.data);
  expect(rasterized.text).toBe("");
  expect(rasterized.images).toBe(1);
  await writeFile(info.outputPath("compression-measurements.json"),JSON.stringify({
    structure:{original:uncompressed.length,optimized:compact.data.length},
    raster:{original:raw.length,optimized:result.data.length},
  },null,2));
});
