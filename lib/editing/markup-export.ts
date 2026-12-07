import { degrees, LineCapStyle, PDFHexString, rgb, type PDFPage } from "pdf-lib";
import { isVector, localToPage, type EditObject } from "./model";
import { strokePath, vectorPath } from "./markup";

const components = (hex: string): [number, number, number] => [1,3,5].map((offset) => parseInt(hex.slice(offset, offset+2),16)/255) as [number,number,number];

export function exportMarkup(page: PDFPage, object: EditObject) {
  if (object.kind === "note") {
    const points = [[0,0],[object.width,0],[0,object.height],[object.width,object.height]]
      .map(([x,y]) => localToPage(object,x,y));
    const xs = points.map(({x})=>x), ys = points.map(({y})=>y);
    const context = page.doc.context;
    const note = context.obj({
      Type: "Annot", Subtype: "Text", Name: "Comment",
      Rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
      Contents: PDFHexString.fromText(object.text), NM: PDFHexString.fromText(object.id),
      C: components(object.color), Open: object.expanded, F: 4, P: page.ref,
    });
    page.node.addAnnot(context.register(note));
    return;
  }
  const ink = object.kind === "signature" && object.medium === "ink" ? object : null;
  const vector = isVector(object) ? object : null;
  if (!ink && !vector) return;
  const style = ink ?? vector!;
  const path = ink ? ink.strokes.map((stroke) => strokePath(stroke.map(({x,y})=>({ x:x*ink.width, y:y*ink.height })))).join(" ") :
    vectorPath(vector!.kind, vector!, vector!.points, vector!.regions, vector!.thickness);
  if (!path) return;
  page.drawSvgPath(path, {
    x: object.x, y: object.y, rotate: degrees(object.angle),
    color: style.fill ? rgb(...components(style.fill)) : undefined,
    borderColor: style.thickness ? rgb(...components(style.color)) : undefined,
    borderWidth: style.thickness, borderLineCap: LineCapStyle.Round,
    opacity: object.opacity, borderOpacity: object.opacity,
  });
}

