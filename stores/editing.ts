import { create } from "zustand";
import { PAGE_PLAN, type PagePlan } from "../lib/management/pages.ts";
import type { OcrPage } from "../lib/intelligence/ocr-model";
import type { EditObject, Edits, Tool } from "../lib/editing/model.ts";

type Selection = { page: string; id: string };
const empty: Edits = {};

interface EditingState {
  tool: Tool;
  current: Edits;
  saved: Edits;
  past: Edits[];
  future: Edits[];
  selection: Selection | null;
  draft: EditObject | null;
  extra: readonly string[];
  locked: string;
}

const initial: EditingState = {
  tool: "read", current: empty, saved: empty, past: [], future: [],
  selection: null, draft: null, extra: [], locked: "Open a PDF to edit.",
};

export const useEditing = create<EditingState>(() => initial);

function commit(current: Edits, selection = useEditing.getState().selection) {
  const state = useEditing.getState();
  useEditing.setState({
    current, selection, draft: null, future: [], past: [...state.past.slice(-59), state.current],
  });
}

export function applyPagePlan(plan: PagePlan, duplicates: Readonly<Record<string,string>> = {}) {
  flushDraft();
  const {current,locked}=useEditing.getState();
  if(locked) return;
  const ids=new Set(plan.pages.map(({id})=>id));
  const next: Record<string,Edits[string]> = Object.fromEntries(Object.entries(current).filter(([key])=>ids.has(key)||key===formKey));
  for(const [index, page] of plan.pages.entries()){
    const old=current[duplicates[page.id]??page.id];
    if(!old)continue;
    next[page.id]={...old,index,rotation:page.rotation,ocr:old.ocr?{...old.ocr,id:page.id}:undefined,objects:duplicates[page.id]
      ?old.objects.map((object)=>({...object,id:crypto.randomUUID()})):old.objects};
  }
  next[PAGE_PLAN]={index:0,rotation:0,objects:[],plan};
  commit(next,null);
  useEditing.setState({extra:[],tool:"read"});
}

export function resetEditor(locked = initial.locked) {
  useEditing.setState({ ...initial, locked });
}

export function setTool(tool: Tool) {
  const state = useEditing.getState();
  if (tool !== "read" && state.locked) return;
  useEditing.setState({ tool, selection: null, draft: null, extra: [] });
}

export function selectObject(selection: Selection | null, extend = false) {
  const state = useEditing.getState();
  const old = state.selection;
  const extra = extend && old?.page === selection?.page && old && selection
    ? [...new Set([...state.extra, old.id])].filter((id) => id !== selection.id) : [];
  useEditing.setState({ selection, extra, draft: null, tool: "select" });
}

export function addBatch(additions: Edits) {
  const { current, locked } = useEditing.getState();
  if (locked) return;
  const result = { ...current };
  for (const [key,page] of Object.entries(additions)) {
    result[key] = { ...current[key], ...page, objects: [...(current[key]?.objects ?? []), ...page.objects] };
  }
  const first = Object.entries(additions)[0];
  if (!first?.[1].objects[0]) return;
  commit(result, { page: first[0], id: first[1].objects[0].id });
  useEditing.setState({ extra: [] });
}

export function putRecognition(records:readonly {page:OcrPage;index:number;rotation:number}[]){
  const {current,locked}=useEditing.getState();
  if(locked||!records.length)return;
  const changed={...current};
  for(const {page,index,rotation} of records)changed[page.id]={index,rotation,objects:current[page.id]?.objects??[],ocr:page};
  commit(changed,null);
}

export function clearRecognition(){
  const {current}=useEditing.getState();
  if(!Object.values(current).some((entry)=>entry.ocr))return;
  commit(Object.fromEntries(Object.entries(current).map(([key,entry])=>[key,{...entry,ocr:undefined}])),null);
}

export function commitNative(page:string,index:number,object:Extract<EditObject,{kind:"native"}>,plan:PagePlan){
  const {current,locked}=useEditing.getState();
  if(locked)return;
  const entry=current[page];
  const objects=(entry?.objects??[]).filter((value)=>value.kind!=="native"||value.before!==object.before);
  commit({...current,[PAGE_PLAN]:current[PAGE_PLAN]??{index:0,rotation:0,objects:[],plan},
    [page]:{...entry,index,rotation:plan.pages[index].rotation,objects:[...objects,object]}},null);
  useEditing.setState({tool:"read",extra:[]});
}

export const formKey = "$forms";
export function setFormValue(object: Extract<EditObject,{kind:"form"}>) {
  const {current,locked}=useEditing.getState();
  if (locked) return;
  const objects=(current[formKey]?.objects ?? []).filter((item)=>item.id!==object.id);
  commit({...current,[formKey]:{index:0,rotation:0,objects:[...objects,object]}},null);
  useEditing.setState({extra:[]});
}

export function addObject(page: string, index: number, object: EditObject) {
  const { current, locked } = useEditing.getState();
  if (locked) return;
  commit({ ...current, [page]: { ...current[page], index, rotation: current[page]?.rotation ?? object.angle, objects: [...(current[page]?.objects ?? []), object] } }, { page, id: object.id });
  useEditing.setState({ tool: "select", extra: [] });
}

export function selectedObject(state: EditingState) {
  const { selection, current, draft } = state;
  return selection ? draft ?? current[selection.page]?.objects.find(({ id }) => id === selection.id) : undefined;
}

export function updateObject(object: EditObject) {
  const { current, selection, locked, extra } = useEditing.getState();
  if (!selection || locked || selection.id !== object.id) return;
  const page = current[selection.page];
  const original = page?.objects.find(({ id }) => id === object.id);
  if (!original) return;
  const keys = Object.keys(object) as (keyof EditObject)[];
  if (keys.every((key) => original[key] === object[key])) {
    useEditing.setState({ draft: null });
    return;
  }
  commit({ ...current, [selection.page]: { ...page, objects: page.objects.map((item) => item.id === object.id ? object : extra.includes(item.id) ? { ...item, x:item.x+object.x-original.x, y:item.y+object.y-original.y } : item) } });
}

export function flushDraft() {
  const { draft } = useEditing.getState();
  if (draft) updateObject(draft);
}

export function removeSelection() {
  const { current, selection, locked, extra } = useEditing.getState();
  if (!selection || locked || !current[selection.page]) return;
  const page = current[selection.page];
  commit({ ...current, [selection.page]: { ...page, objects: page.objects.filter(({ id }) => id !== selection.id && !extra.includes(id)) } }, null);
  useEditing.setState({extra:[]});
}

export function duplicateSelection() {
  const state = useEditing.getState();
  const object = selectedObject(state);
  if (!state.selection || !object || state.locked) return;
  const { page } = state.selection;
  const source=state.current[page];
  const copies=[object,...source.objects.filter((item)=>state.extra.includes(item.id))].map((item)=>({ ...item,id:crypto.randomUUID(),x:item.x+12,y:item.y-12 }));
  addBatch({[page]:{...source,objects:copies}});
  useEditing.setState({extra:copies.slice(1).map(({id})=>id)});
}

export function reorderSelection(direction: -1 | 1 | "front" | "back") {
  const { current, selection, locked, extra } = useEditing.getState();
  if (!selection || locked) return;
  const page = current[selection.page];
  if (!page) return;
  const selected=new Set([selection.id,...extra]);
  let objects = [...page.objects];
  if(direction==="front"||direction==="back"){
    const picked=objects.filter(({id})=>selected.has(id));
    const others=objects.filter(({id})=>!selected.has(id));
    objects=direction==="front"?[...others,...picked]:[...picked,...others];
  }else{
    const start=direction===1?objects.length-2:1;
    for(let index=start;index>=0&&index<objects.length;index-=direction){
      const target=index+direction;
      if(target>=0&&target<objects.length&&selected.has(objects[index].id)&&!selected.has(objects[target].id)){
        [objects[index],objects[target]]=[objects[target],objects[index]];
      }
    }
  }
  if(objects.every((object,index)=>object===page.objects[index]))return;
  commit({ ...current, [selection.page]: { ...page, objects } });
}

export function history(direction: "undo" | "redo") {
  const { past, future, current, locked } = useEditing.getState();
  if (locked) return;
  if (direction === "undo" && past.length) useEditing.setState({
    current: past[past.length - 1], past: past.slice(0, -1), future: [current, ...future], selection: null, draft: null, extra: [],
  });
  if (direction === "redo" && future.length) useEditing.setState({
    current: future[0], past: [...past, current], future: future.slice(1), selection: null, draft: null,
  });
}

export const hasObjects = (edits: Edits) => Object.values(edits).some(({ objects, plan }) => objects.length > 0 || !!plan);
export const isDirty = (state: EditingState) =>
  Boolean(state.draft) || (state.current !== state.saved && (hasObjects(state.current) || hasObjects(state.saved)));

