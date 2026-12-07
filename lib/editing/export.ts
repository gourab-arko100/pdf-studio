import { bengaliFont,bengaliOutlines } from "../intelligence/bengali";
import { changeNative } from "../intelligence/native";
import { writeSearchable } from "../intelligence/searchable";
import fontkit from "@pdf-lib/fontkit";
import { degrees, PDFDict, PDFName, rgb, type PDFFont, type PDFImage } from "pdf-lib";
import { PAGE_PLAN } from "../management/pages";
import { composePages, describeSource, hasSignature, openOriginal } from "../management/compose";
import { exportMarkup } from "./markup-export";
import { applyForms, describeForms } from "./forms";
import { isImage, isText, localToPage, type FormObject, type Edits } from "./model";
import { fontName, layoutText, loadFont } from "./fonts";

const color = (hex: string) => rgb(
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
);

export async function inspectOriginal(file: Blob) {
  const pdf = await openOriginal(file);
  const signed = pdf.context.enumerateIndirectObjects().some(([, value]) =>
    value instanceof PDFDict && value.has(PDFName.of("ByteRange")));
  return { signed, fields: describeForms(pdf), source: describeSource(pdf) };
}

export async function exportPdf(file: Blob, edits: Edits, progress: (value: string) => void, flatten = false) {
  progress("Reading the original PDF…");
  const original = await openOriginal(file);
  const fonts = new Map<string, PDFFont>();
  const images = new Map<Blob, PDFImage>();
  if(Object.values(edits).some(({objects})=>objects.some(({kind})=>kind==="native"))&&
    (hasSignature(original)||original.catalog.has(PDFName.of("StructTreeRoot"))))throw new Error("Native editing is unavailable for signed or tagged PDFs.");
  const plan = edits[PAGE_PLAN]?.plan;
  const {pdf,pages} = plan ? await composePages(original,plan,progress) : {pdf:original,pages:original.getPages()};
  pdf.registerFontkit(fontkit);
  const workingIndexes = new Map(plan?.pages.map(({id},index)=>[id,index]));
  const formEdits: FormObject[] = [];
  for (const [key,entry] of Object.entries(edits)) {
    const {objects}=entry;
    const index=plan && key!=="$forms"?workingIndexes.get(key):entry.index;
    if(index===undefined) continue;
    if (!objects.length) continue;
    const page = pages[index];
    if (!page) throw new Error("An edited page is missing from the original PDF.");
    progress(`Applying edits to page ${index + 1}…`);
    const nativeEdits=objects.filter((item)=>item.kind==="native");
    if(nativeEdits.length)await changeNative(page,nativeEdits);
    for (const object of objects) {
      if(object.kind==="native")continue;
      if(object.kind==="searchable"){await writeSearchable(page,object,fonts);continue;}
      if (object.kind === "form") { formEdits.push(object); continue; }
      exportMarkup(page, object);
      const rotate = degrees(object.angle);
      const { x, y } = localToPage(object, 0, object.height);
      if (object.kind === "whiteout" || object.kind === "replace") {
        page.drawRectangle({
          x, y, width: object.width, height: object.height, rotate, color: color(object.cover),
          opacity: object.kind === "whiteout" ? object.opacity : 1, borderWidth: 0,
        });
      }
      if (isImage(object)) {
        let image = images.get(object.image);
        if (!image) {
          const bytes = await object.image.arrayBuffer();
          image = await (object.format === "png" ? pdf.embedPng(bytes) : pdf.embedJpg(bytes));
          images.set(object.image, image);
        }
        page.drawImage(image, { x, y, width: object.width, height: object.height, rotate, opacity: object.opacity });
      }
      if (isText(object)) {
        if (!object.text.trim()) continue;
        if(object.family==="Bengali"){
          const outlines=bengaliOutlines(object,await bengaliFont());
          if(outlines.missing)throw new Error(`Page ${index+1} has characters outside the supported Bengali font.`);
          if(outlines.path)page.drawSvgPath(outlines.path,{x:object.x,y:object.y,rotate,color:color(object.color),opacity:object.opacity,borderWidth:0});
          continue;
        }
        const name = fontName(object);
        const { bytes, font: metrics } = await loadFont(name);
        const result = layoutText(object, metrics);
        if (result.missing) throw new Error(`Page ${index + 1} has text with unsupported characters. Edit the text before exporting.`);
        let font = fonts.get(name);
        if (!font) {
          font = await pdf.embedFont(bytes, { subset: true, customName: name, features: { kern: false, liga: false } });
          fonts.set(name, font);
        }
        for (const line of result.lines) {
          if (!line.text) continue;
          const baseline = localToPage(object, line.x, line.y);
          page.drawText(line.text, {
            ...baseline, font, size: object.size, color: color(object.color), opacity: object.opacity, rotate,
          });
        }
      }
    }
  }
  applyForms(pdf, formEdits, flatten);
  progress("Writing the edited PDF…");
  return pdf.save({ addDefaultPage: false, updateFieldAppearances: false });
}

