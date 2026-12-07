import { expect, test, type Page } from "@playwright/test";
import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { readFile, writeFile } from "node:fs/promises";

async function fixture(withForm=false) {
  const pdf=await PDFDocument.create();
  const font=await pdf.embedFont(StandardFonts.Helvetica);
  const first=pdf.addPage([500,650]);
  first.setCropBox(20,30,455,590);
  first.drawText("A local text line",{x:70,y:510,size:22,font});
  first.drawText("Another original line",{x:70,y:475,size:22,font});
  first.drawRectangle({x:45,y:95,width:45,height:32,color:rgb(.15,.4,.7)});
  const second=pdf.addPage([650,470]);
  second.setRotation(degrees(90));
  second.setCropBox(17,22,605,405);
  second.drawText("Rotated content",{x:100,y:260,size:22,font});
  if(withForm){
    const form=pdf.getForm();
    const name=form.createTextField("Name");
    name.addToPage(first,{x:70,y:380,width:170,height:30});
    const confirm=form.createCheckBox("Approved");
    confirm.addToPage(first,{x:70,y:325,width:20,height:20});
    const choice=form.createDropdown("Category");
    choice.setOptions(["One","Two"]);
    choice.addToPage(first,{x:70,y:265,width:110,height:22});
    const radio=form.createRadioGroup("Priority");
    radio.addOptionToPage("Low", first, {x:75,y:220});
    radio.addOptionToPage("High",first,{x:100,y:220});
    const list=form.createOptionList("Options");
    list.addOptions(["Alpha","Beta","Gamma"]);
    list.enableMultiselect();
    list.addToPage(first,{x:130,y:120,width:120,height:80});
  }
  return Buffer.from(await pdf.save());
}

async function open(page:Page,bytes:Buffer,name="markup-test.pdf"){
  await page.getByLabel("Choose a PDF file").setInputFiles({name,mimeType:"application/pdf",buffer:bytes});
  await expect(page.getByRole("status").filter({hasText:/^Ready$/})).toBeVisible();
  await expect(page.getByLabel("Markup tools")).toBeEnabled();
  await page.getByRole("button",{name:"Fit to page",exact:true}).click();
}
const layer=(page:Page,n=1)=>page.locator(`[data-edit-page="${n}"]`);
async function at(page:Page,x:number,y:number,n=1){
  await expect(layer(page,n)).toBeVisible();
  const box=(await layer(page,n).boundingBox())!;
  return {x:box.x+x*box.width,y:box.y+y*box.height};
}
async function drag(page:Page, x:number,y:number,toX:number,toY:number,n=1){
  const a=await at(page,x,y,n),b=await at(page,toX,toY,n);
  await page.mouse.move(a.x,a.y);
  await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:8});await page.mouse.up();
}
async function mark(page:Page,kind:string){
  await page.getByLabel("Markup tools").selectOption(kind);
}
async function exportFile(page:Page,flatten=false){
  await page.getByRole("button",{name:"Download edited PDF"}).click();
  if(flatten)await page.getByLabel("Flatten form fields into page content").check();
  const event=page.waitForEvent("download");
  await page.getByRole("button",{name:"Export PDF",exact:true}).click();
  const file=await event;
  return readFile((await file.path())!);
}
async function enter(page:Page,name:string,value:string){
  const field=page.getByLabel(name,{exact:true});
  await field.fill(value);await field.press("Tab");
}
test.use({viewport:{width:1340,height:930},deviceScaleFactor:2});
test.beforeEach(async({page})=>{await page.goto("/");});

test("rapid fit and view switching retains a single synchronized PDF.js text run",async({page})=>{
  await open(page,await fixture());
  for(let i=0;i<3;i++){
    await page.getByRole("button",{name:"Fit to width",exact:true}).click();
    await page.getByRole("button",{name:"Switch to single-page view"}).click();
    await page.getByRole("button",{name:"Fit to page",exact:true}).click();
    await page.getByRole("button",{name:"Switch to continuous view"}).click();
  }
  const matches=page.locator('.pdfViewer [data-page-number="1"] .textLayer [role="presentation"]').getByText("A local text line",{exact:true});
  await expect(matches).toHaveCount(1);
  await expect(page.locator('.pdfViewer [data-page-number="1"] > .textLayer')).toHaveCount(1);
  await page.getByRole("button",{name:"Search document"}).click();
  await page.getByRole("textbox",{name:"Search text"}).fill("Another original");
  await expect(page.locator(".highlight.selected").first()).toBeVisible();
});

test("marks multiple text lines, draws and erases vectors, and exports a native note",async({page},info)=>{
  const original=await fixture();
  await open(page,original);
  const text=page.locator('.pdfViewer [data-page-number="1"] .textLayer');
  await expect(text.getByText("Another original line",{exact:true})).toBeVisible();
  await text.evaluate((element)=>{
    const runs=element.querySelectorAll("span[role=presentation]");
    const range=document.createRange();
    range.setStart(runs[0].firstChild!,2);range.setEnd(runs[1].firstChild!,11);
    window.getSelection()?.removeAllRanges();window.getSelection()?.addRange(range);
  });
  await mark(page,"highlight");
  await expect(layer(page).locator('[data-edit-object="highlight"] path')).toHaveAttribute("d",/Z.*M/);
  for(const [kind,y] of [["underline",.39],["strike",.43],["pen",.49],["rounded",.58],["arrow",.73]] as const){
    await mark(page,kind);
    await drag(page,.24,y,.47,y+.04);
    await expect(layer(page).locator(`[data-edit-object="${kind}"]`)).toHaveCount(1);
    if(kind==="rounded"){
      const shape=layer(page).locator('[data-edit-object="rounded"]');
      const before=await shape.getAttribute("transform");
      await enter(page,"Rotation °","24");
      await expect(shape).not.toHaveAttribute("transform",before!);
    }
  }
  await enter(page,"Rotation °","15");
  await mark(page,"eraser");
  const point=await at(page,.34,.51);
  await page.mouse.click(point.x,point.y);
  await expect(layer(page).locator('[data-edit-object="pen"]')).toHaveCount(0);
  await page.getByRole("button",{name:"Undo edit"}).click();
  await expect(layer(page).locator('[data-edit-object="pen"]')).toHaveCount(1);
  await page.getByLabel("Document tools").selectOption("note");
  const place=await at(page,.53,.36);
  await page.mouse.click(place.x,place.y);
  await enter(page,"Note text","Review this line.");
  const bytes=await exportFile(page);
  await writeFile(info.outputPath("vectors-and-note.pdf"),bytes);
  const exported=await PDFDocument.load(bytes);
  expect(exported.getPageCount()).toBe(2);
  expect(exported.getPage(0).getCropBox()).toEqual({x:20,y:30,width:455,height:590});
  expect(exported.getPage(1).getRotation().angle).toBe(90);
  const notes=exported.context.enumerateIndirectObjects().map(([,object])=>object.toString()).join("\n");
  expect(notes).toContain("/Subtype /Text");
  const content = await page.evaluate(async (buffer) => {
    const lib=(globalThis as typeof globalThis & {pdfjsLib:typeof import("pdfjs-dist")}).pdfjsLib;
    const task=lib.getDocument({data:Uint8Array.from(buffer),isEvalSupported:false});
    try { const p=await (await task.promise).getPage(1); return (await p.getAnnotations()).map((note)=>note.contentsObj?.str); }
    finally { await task.destroy(); }
  },[...bytes]);
  expect(content).toContain("Review this line.");
  await open(page,bytes,"exported.pdf");
  await expect(page.locator(".textLayer").first()).toContainText("Another original line");
  const download=page.waitForEvent("download");
  await page.getByRole("button",{name:"Download original PDF"}).click();
  expect(await readFile((await (await download).path())!)).toEqual(bytes);
});

test("exports drawn, typed and uploaded signatures with an atomic multipage watermark",async({page},info)=>{
  await open(page,await fixture());
  await page.getByLabel("Document tools").selectOption("signature");
  const pad=(await page.getByLabel("Signature drawing pad").boundingBox())!;
  await page.mouse.move(pad.x+30,pad.y+62);await page.mouse.down();
  await page.mouse.move(pad.x+73,pad.y+30,{steps:5});await page.mouse.move(pad.x+119,pad.y+52,{steps:5});await page.mouse.up();
  await page.getByRole("button",{name:"Place signature"}).click();
  let place=await at(page,.22,.40);await page.mouse.click(place.x,place.y);
  await page.getByLabel("Document tools").selectOption("signature");
  await page.getByLabel("Source").selectOption("text");
  await page.getByLabel("Name",{exact:true}).fill("Alex Studio");
  await page.getByRole("button",{name:"Place signature"}).click();
  place=await at(page,.22,.53);await page.mouse.click(place.x,place.y);
  const png=await page.evaluate(()=>{
    const c=document.createElement("canvas");c.width=75;c.height=40;
    const ctx=c.getContext("2d")!;ctx.fillStyle="#093e58";ctx.fillRect(5,12,40,8);
    return c.toDataURL().split(",")[1];
  });
  await page.getByLabel("Document tools").selectOption("signature");
  await page.getByLabel("Source").selectOption("image");
  await page.getByLabel("Local image").setInputFiles({name:"ink.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
  await page.getByRole("button",{name:"Place signature"}).click();
  place=await at(page,.22,.66);await page.mouse.click(place.x,place.y);
  await expect(layer(page).locator('[data-edit-object="signature"]')).toHaveCount(3);
  await page.getByLabel("Document tools").selectOption("watermark");
  await page.getByLabel("Watermark text").fill("Review copy");
  await page.getByRole("dialog",{name:"Watermark"}).getByRole("combobox",{name:"Pages",exact:true}).selectOption("all");
  await page.getByRole("button",{name:"Apply watermark"}).click();
  await expect(layer(page).locator('[data-edit-object="watermark"]')).toHaveCount(1);
  await page.getByRole("button",{name:"Undo edit"}).click();
  await expect(layer(page).locator('[data-edit-object="watermark"]')).toHaveCount(0);
  await page.getByRole("button",{name:"Redo edit"}).click();
  await page.getByLabel("Document tools").selectOption("watermark");
  await page.getByLabel("Source").selectOption("image");
  await page.getByLabel("Local image").setInputFiles({name:"stamp.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
  await page.getByLabel("Position").selectOption("bottom");
  await page.getByRole("button",{name:"Apply watermark"}).click();
  const bytes=await exportFile(page);
  await writeFile(info.outputPath("signatures-and-watermarks.pdf"),bytes);
  const pdf=await PDFDocument.load(bytes);
  const resources=pdf.context.enumerateIndirectObjects().map(([,object])=>object.toString()).join("\n");
  expect(resources).toContain("GreatVibes");
  expect(resources).toContain("/SMask");
  await open(page,bytes,"signed-copy.pdf");
  await expect(page.locator('.pdfViewer [data-page-number="1"] .textLayer')).toContainText("Alex Studio");
  await page.getByRole("button",{name:"Next page",exact:true}).click();
  await expect(page.locator('.pdfViewer [data-page-number="2"] .textLayer')).toContainText("Review copy");
});

test("exports supported AcroForm values and flattens only on request",async({page})=>{
  await open(page,await fixture(true));
  await page.getByLabel("Document tools").selectOption("forms");
  await expect(page.getByLabel("On-page field: Name",{exact:true})).toBeVisible();
  await enter(page,"On-page field: Name","Ada Example");
  await expect(page.getByLabel("Name",{exact:true})).toHaveValue("Ada Example");
  await page.getByLabel("Approved",{exact:true}).check();
  await page.getByLabel("Category",{exact:true}).selectOption("Two");
  await page.getByLabel("Priority",{exact:true}).selectOption("High");
  await page.getByLabel("Options",{exact:true}).selectOption(["Alpha","Gamma"]);
  const output=await exportFile(page);
  const form=(await PDFDocument.load(output)).getForm();
  expect(form.getTextField("Name").getText()).toBe("Ada Example");
  expect(form.getCheckBox("Approved").isChecked()).toBe(true);
  expect(form.getDropdown("Category").getSelected()).toEqual(["Two"]);
  expect(form.getRadioGroup("Priority").getSelected()).toBe("High");
  expect(form.getOptionList("Options").getSelected()).toEqual(["Alpha","Gamma"]);
  const pdfJsName=await page.evaluate(async (buffer)=>{
    const lib=(globalThis as typeof globalThis & {pdfjsLib:typeof import("pdfjs-dist")}).pdfjsLib;
    const task=lib.getDocument({data:Uint8Array.from(buffer),isEvalSupported:false});
    try {const first=await (await task.promise).getPage(1);const widgets=await first.getAnnotations();return widgets.find((widget)=>widget.fieldName==="Name")?.fieldValue;}
    finally {await task.destroy();}
  },[...output]);
  expect(pdfJsName).toBe("Ada Example");
  const flat=await exportFile(page,true);
  expect((await PDFDocument.load(flat)).getForm().getFields()).toHaveLength(0);
});


test("touch pen creates a single undoable vector stroke",async({browser,browserName})=>{
  test.skip(browserName!=="chromium","Uses Chromium touch emulation protocol.");
  const context=await browser.newContext({viewport:{width:410,height:850},hasTouch:true,deviceScaleFactor:2});
  try{
    const mobile=await context.newPage();
    await mobile.goto("/");
    await open(mobile,await fixture());
    await mark(mobile,"pen");
    const a=await at(mobile,.25,.35), b=await at(mobile,.55,.41);
    const client=await context.newCDPSession(mobile);
    await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[a]});
    for(let i=1;i<=6;i++)await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:a.x+(b.x-a.x)*i/6,y:a.y+(b.y-a.y)*i/6}]});
    await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    await expect(layer(mobile).locator('[data-edit-object="pen"]')).toHaveCount(1);
    await mobile.getByRole("button",{name:"Undo edit"}).click();
    await expect(layer(mobile).locator('[data-edit-object="pen"]')).toHaveCount(0);
  }finally{await context.close();}
});
