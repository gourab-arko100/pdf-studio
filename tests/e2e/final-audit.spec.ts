import { expect, test, type Page } from "@playwright/test";
import { PDFDocument, StandardFonts, rgb, concatTransformationMatrix } from "pdf-lib";
import { readFile } from "node:fs/promises";

async function open(page: Page, bytes: Uint8Array) {
  await page.getByLabel("Choose a PDF file").setInputFiles({ name:"audit.pdf", mimeType:"application/pdf", buffer:Buffer.from(bytes) });
  await expect(page.getByRole("button",{name:"Organize pages",exact:true})).toBeEnabled({timeout:15000});
  await page.getByRole("button",{name:"Fit to page",exact:true}).click();
}

test("a missing OCR language model fails visibly and can be retried", async ({page}) => {
  test.setTimeout(55000);
  await page.goto("/");
  const png=await page.evaluate(()=>{
    const canvas=document.createElement("canvas");
    canvas.width=1500;canvas.height=900;
    const ctx=canvas.getContext("2d")!;
    ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle="#000";ctx.font="bold 70px Arial";
    ctx.fillText("RETRY DOCUMENT",160,280);
    ctx.fillText("REFERENCE NUMBER 49612",160,480);
    return canvas.toDataURL().split(",")[1];
  });
  const pdf=await PDFDocument.create();
  const image=await pdf.embedPng(Buffer.from(png,"base64"));
  pdf.addPage([750,450]).drawImage(image,{x:0,y:0,width:750,height:450});
  await open(page,await pdf.save());
  let rejected=0;
  await page.route("**/ocr-models/eng.traineddata.gz",async route=>{
    rejected++;
    await route.fulfill({status:404,body:"fixture unavailable"});
  });
  await page.getByLabel("Intelligent tools").selectOption("ocr");
  const dialog=page.getByRole("dialog",{name:"Recognize text"});
  await dialog.getByRole("button",{name:"Start OCR",exact:true}).click();
  await expect(dialog.getByText(/local OCR engine could not start/)).toBeVisible({timeout:20000});
  expect(rejected).toBeGreaterThan(0);
  await page.unroute("**/ocr-models/eng.traineddata.gz");
  await dialog.getByRole("button",{name:/Retry failed/}).click();
  await expect(dialog.getByText("RETRY DOCUMENT",{exact:true})).toBeVisible({timeout:20000});
  await expect(dialog.getByText("REFERENCE NUMBER 49612",{exact:true})).toBeVisible();
});

test("native edit rejects graphics transforms and embedded Type 0 fonts",async({page})=>{
  await page.goto("/");
  const pdf=await PDFDocument.create();
  const font=await pdf.embedFont(StandardFonts.Courier);
  const transformed=pdf.addPage([400,600]);
  transformed.pushOperators(concatTransformationMatrix(1,0,.2,1,0,0));
  transformed.drawText("TRANSFORMED",{font,x:90,y:450,size:20});
  const {default:fontkit}=await import("@pdf-lib/fontkit");
  pdf.registerFontkit(fontkit);
  const embedded=await pdf.embedFont(await readFile("public/studio-fonts/LiberationSans-Regular.ttf"),{subset:true});
  pdf.addPage([400,600]).drawText("CUSTOMFONT",{font:embedded,x:90,y:450,size:20});
  const warnings=await page.evaluate(async bytes=>{
    const request=(index:number,before:string)=>new Promise<string>((resolve,reject)=>{
      const worker=new Worker("/pdf-engine/edit-worker.mjs",{type:"module"});
      worker.onmessage=({data})=>{
        worker.terminate();
        if(data.kind==="error")resolve(data.message);
        else reject(new Error("Unsupported run passed preflight"));
      };
      worker.onerror=()=>{worker.terminate();reject(new Error("Worker failed"));};
      worker.postMessage({operation:"native",file:new Blob([Uint8Array.from(bytes)]),index,before});
    });
    return Promise.all([request(0,"TRANSFORMED"),request(1,"CUSTOMFONT")]);
  },[...await pdf.save()]);
  expect(warnings[0]).toContain("transformations");
  expect(warnings[1]).toContain("unique");
});

test("native edit follows reorganized copies and keeps the source download intact",async({page})=>{
  await page.goto("/");
  const pdf=await PDFDocument.create();
  const font=await pdf.embedFont(StandardFonts.Courier);
  for(const [index,text] of ["ALPHASOURCE","BRAVOSOURCE"].entries()){
    const sheet=pdf.addPage([400,600]);
    sheet.drawText(text,{font,x:95,y:400,size:23,color:rgb(0,0,0)});
    sheet.drawText("PAGEID"+index,{font,x:95,y:325,size:18});
  }
  const bytes=await pdf.save();
  await open(page,bytes);
  await page.getByRole("button",{name:"Organize pages",exact:true}).click();
  const organizer=page.getByRole("dialog",{name:"Organize PDF"});
  await organizer.getByRole("button",{name:"Select page 2",exact:true}).click();
  await organizer.getByRole("button",{name:"Move to start",exact:true}).click();
  await organizer.getByRole("button",{name:"Select page 1",exact:true}).click();
  await organizer.getByRole("button",{name:"Duplicate after each",exact:true}).click();
  await organizer.getByRole("button",{name:"Back to editor",exact:true}).click();
  const first=page.locator('.pdfViewer [data-page-number="1"] .textLayer');
  await expect(first).toContainText("BRAVOSOURCE",{timeout:15000});
  await page.getByLabel("Document tools").selectOption("native");
  const target=first.getByText("BRAVOSOURCE",{exact:true}).first();
  const box=(await target.boundingBox())!;
  await page.mouse.click(box.x+box.width*.4,box.y+box.height*.5);
  const native=page.getByRole("dialog",{name:"Edit original text"});
  await native.getByLabel("Native replacement").fill("NATIVEEDIT");
  await native.getByRole("button",{name:"Apply native edit"}).click();
  await expect(first).toContainText("NATIVEEDIT",{timeout:15000});
  await page.getByRole("button",{name:"Undo edit"}).click();
  await expect(first).toContainText("BRAVOSOURCE",{timeout:15000});
  await page.getByRole("button",{name:"Redo edit"}).click();
  await expect(first).toContainText("NATIVEEDIT",{timeout:15000});
  const download=page.waitForEvent("download");
  await page.getByRole("button",{name:"Download original PDF"}).click();
  expect(await readFile((await (await download).path())!)).toEqual(Buffer.from(bytes));
  await page.getByRole("button",{name:"Download edited PDF"}).click();
  const exported=page.waitForEvent("download");
  await page.getByRole("button",{name:"Export PDF",exact:true}).click();
  const payload=await readFile((await (await exported).path())!);
  const extracted=await page.evaluate(async bytes=>{
    const lib=(globalThis as typeof globalThis&{pdfjsLib:typeof import("pdfjs-dist")}).pdfjsLib;
    const task=lib.getDocument({data:Uint8Array.from(bytes),standardFontDataUrl:"/pdf-engine/standard_fonts/"});
    try{
      const doc=await task.promise;
      const result=[];
      for(let i=1;i<=doc.numPages;i++){
        const content=await (await doc.getPage(i)).getTextContent();
        result.push(content.items.flatMap(x=>"str" in x?[x.str]:[]).join(""));
      }
      return result;
    }finally{await task.destroy();}
  },[...payload]);
  expect(extracted).toEqual(["NATIVEEDITPAGEID1","BRAVOSOURCEPAGEID1","ALPHASOURCEPAGEID0"]);
});
