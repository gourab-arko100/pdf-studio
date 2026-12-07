import { localToPage, pageToLocal, type Frame, type Point, type VectorObject } from "./model";
import { defaultStyle, type VectorKind } from "./markup";

export function vectorFromPoints(kind: VectorKind, points: readonly Point[], angle: number, square = false): VectorObject {
  const base = { ...points[0], angle, width: 0, height: 0 };
  const local = points.map((point) => pageToLocal(base, point));
  const xs = local.map(({x})=>x), ys = local.map(({y})=>y);
  const left=Math.min(...xs), top=Math.min(...ys);
  let width=Math.max(.05, Math.max(...xs)-left), height=Math.max(.05,Math.max(...ys)-top);
  if (kind === "circle" || square) width=height=Math.max(width,height);
  return {
    ...localToPage(base,left,top), width, height, angle, kind, id: crypto.randomUUID(), ...defaultStyle(kind),
    points: local.map(({x,y})=>({x:(x-left)/width,y:(y-top)/height})), regions: [],
  };
}

export function vectorFromRegions(kind: "highlight" | "underline" | "strike", regions: readonly Frame[], angle: number) {
  const bounds = vectorFromPoints(kind, regions.flatMap((r)=>[r,localToPage(r,r.width,r.height)]), angle);
  return { ...bounds, regions: regions.map((region) => {
    const {x,y} = pageToLocal(bounds,region);
    return { ...region,x:x/bounds.width,y:y/bounds.height,width:region.width/bounds.width,height:region.height/bounds.height };
  }) };
}

