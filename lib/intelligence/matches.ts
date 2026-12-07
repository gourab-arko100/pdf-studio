import type { Edits,Frame } from "../editing/model";
import type { PagePlan } from "../management/pages";
export type SearchSource="original"|"ocr"|"edited"|"replacement";
export interface Target {page:string;frame:Frame;index:number;label:string}
function contains(value:string,query:string,caseSensitive:boolean,whole:boolean){
  if(!caseSensitive){value=value.toLocaleLowerCase();query=query.toLocaleLowerCase();}
  if(!whole)return value.includes(query);
  const literal=query.replace(/[.*+?^$${}()|[\]\\]/g,"\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_])${literal}(?![\\p{L}\\p{N}\\p{M}_])`,"u").test(value);
}
export function findLocal(edits:Edits,plan:PagePlan|undefined,source:SearchSource,query:string,caseSensitive:boolean,whole:boolean){
  if(source==="original"||!query.trim())return [];
  const indexes=new Map(plan?.pages.map(({id},i)=>[id,i]));
  const result:Target[]=[];
  for(const [page,entry] of Object.entries(edits)){
    const index=plan?indexes.get(page):entry.index;
    if(index===undefined)continue;
    const segments=source==="ocr"?entry.ocr?.lines.map(({text,frame})=>({text,frame}))??[]:
      entry.objects.flatMap<{text:string;frame:Frame}>((object)=>source==="replacement"&&object.kind==="replace"?
        [{text:object.text,frame:object}]:source==="edited"&&object.kind!=="replace"&&"text" in object&&object.kind!=="note"?
        [{text:object.text,frame:object}]:[]);
    for(const {text,frame} of segments)if(contains(text,query,caseSensitive,whole))result.push({page,frame,index,label:text});
  }
  return result.sort((a,b)=>a.index-b.index);
}

