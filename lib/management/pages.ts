export interface Box { x: number; y: number; width: number; height: number }
export interface SourcePage {
  reference: string;
  media: Box;
  crop: Box;
  rotation: number;
  userUnit: number;
  widget: boolean;
  annotations: string[];
}
export interface SourceInfo { pages: SourcePage[]; restriction: string }
export interface WorkingPage extends SourcePage {
  id: string;
  sourceId: string;
  sourceIndex: number;
  originalCrop: Box;
  originalRotation: number;
  source?: File;
}
export interface PagePlan { mainId: string; pages: readonly WorkingPage[] }
export const PAGE_PLAN = "$page-plan";

export const presets = {
  A4: [595.28, 841.89], A3: [841.89, 1190.55], A5: [419.53, 595.28],
  Letter: [612, 792], Legal: [612, 1008],
} as const;

export function sourcePages(info: SourceInfo, sourceId: string, file?: File): WorkingPage[] {
  return info.pages.map((page, sourceIndex) => ({
    ...page,
    sourceId, sourceIndex, source: file, originalCrop: page.crop, originalRotation: page.rotation,
    id: file ? crypto.randomUUID() : `${sourceId}:${page.reference || sourceIndex + 1}`,
  }));
}

export function blankPage(width: number, height: number): WorkingPage {
  if (!Number.isFinite(width) || !Number.isFinite(height) || Math.min(width,height) < 10 || Math.max(width,height) > 14400) {
    throw new Error("Enter page dimensions between 10 and 14,400 pt.");
  }
  const id = crypto.randomUUID();
  const box = { x:0,y:0,width,height };
  return { id, sourceId: "blank", sourceIndex: -1, reference: "", crop:box, originalCrop:box, media:box,
    rotation:0, originalRotation:0, userUnit:1, widget:false, annotations:[] };
}

export const normalizeRotation = (value: number) => ((value % 360) + 360) % 360;
export function visibleSize(page: Pick<WorkingPage,"rotation"|"crop"|"userUnit">) {
  const sideways=page.rotation % 180 !== 0;
  return { width: (sideways?page.crop.height:page.crop.width)*page.userUnit,
    height:(sideways?page.crop.width:page.crop.height)*page.userUnit };
}

export function movePages(pages: readonly WorkingPage[], selected: ReadonlySet<string>, target: number) {
  const picked = pages.filter(({id})=>selected.has(id));
  const rest=pages.filter(({id})=>!selected.has(id));
  const index=pages.slice(0,target).filter(({id})=>!selected.has(id)).length;
  return [...rest.slice(0,index),...picked,...rest.slice(index)];
}

export function cropMargins(page: WorkingPage, margins: {left:number;right:number;top:number;bottom:number}): Box {
  const {left:l,right:r,top:t,bottom:b}=margins;
  if ([l,r,t,b].some((v)=>!Number.isFinite(v)||v<0)) throw new Error("Crop margins must be non-negative numbers.");
  const {x,y,width,height}=page.crop;
  let result: Box;
  switch (normalizeRotation(page.rotation)) {
    case 90: result={x:x+t,y:y+l,width:width-t-b,height:height-l-r}; break;
    case 180: result={x:x+r,y:y+t,width:width-l-r,height:height-t-b}; break;
    case 270: result={x:x+b,y:y+r,width:width-t-b,height:height-l-r}; break;
    default: result={x:x+l,y:y+b,width:width-l-r,height:height-t-b};
  }
  if (result.width<5 || result.height<5) throw new Error("Crop margins leave less than 5 pt of visible page.");
  return result;
}

export function displayPoint(page: WorkingPage, across: number, down: number) {
  const {x,y,width,height}=page.crop;
  switch (normalizeRotation(page.rotation)) {
    case 90: return {x:x+down,y:y+across};
    case 180: return {x:x+width-across,y:y+down};
    case 270: return {x:x+width-down,y:y+height-across};
    default: return {x:x+across,y:y+height-down};
  }
}

export function parseRanges(input: string, total: number): number[][] {
  const used=new Set<number>();
  return input.split(",").map((segment)=>{
    const m=/^(\d+)\s*(?:-\s*(\d+))?$/.exec(segment.trim());
    if (!m) throw new Error("Enter page ranges such as 1-3, 5, 8-12.");
    const start=Number(m[1]), end=Number(m[2]??m[1]);
    if (!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<1||end>total||end<start) {
      throw new Error(`Enter ascending ranges from 1 to ${total}.`);
    }
    return Array.from({length:end-start+1},(_,i)=>{
      const page=start+i;
      if(used.has(page)) throw new Error(`Page ${page} appears more than once.`);
      used.add(page); return page;
    });
  });
}

