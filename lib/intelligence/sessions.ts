import type { Edits } from "../editing/model";
import type { useView } from "../../stores/view";

const DB="pdf-studio-recovery";
const STORE="sessions";
const CATALOG="catalog";
const VERSION=2;
type View=ReturnType<typeof useView.getState>;
export interface SessionSnapshot {
  file:File;
  edits:Edits;
  view:Pick<View,"page"|"zoom"|"single"|"thumbnails">;
}
export interface SavedSession extends SessionSnapshot {
  id:string;
  name:string;
  modified:number;
  bytes:number;
  version:1;
}

export type SessionInfo=Omit<SavedSession,keyof SessionSnapshot>;
type StoredSession=SessionInfo&{snapshot:unknown};

function sessionInfo({id,name,modified,bytes,version}:StoredSession):SessionInfo{
  return {id,name,modified,bytes,version};
}

function connect():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    if(!globalThis.indexedDB){reject(new Error("Browser recovery storage is unavailable."));return;}
    const request=indexedDB.open(DB,VERSION);
    request.onupgradeneeded=()=>{
      const database=request.result;
      const records=database.objectStoreNames.contains(STORE)
        ?request.transaction!.objectStore(STORE):database.createObjectStore(STORE,{keyPath:"id"});
      const catalog=database.createObjectStore(CATALOG,{keyPath:"id"});
      const cursor=records.openCursor();
      cursor.onsuccess=()=>{
        const row=cursor.result;
        if(!row)return;
        catalog.put(sessionInfo(row.value as StoredSession));
        row.continue();
      };
    };
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(new Error("Close another PDF Studio tab to enable recovery storage."));
    request.onsuccess=()=>{
      request.result.onversionchange=()=>request.result.close();
      resolve(request.result);
    };
  });
}

async function transaction<T>(access:IDBTransactionMode,run:(store:IDBObjectStore,catalog:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const database=await connect();
  try{
    return await new Promise<T>((resolve,reject)=>{
      const tx=database.transaction([STORE,CATALOG],access);
      let request:IDBRequest<T>;
      try{request=run(tx.objectStore(STORE),tx.objectStore(CATALOG));}
      catch(cause){tx.abort();reject(cause);return;}
      tx.oncomplete=()=>resolve(request.result);
      tx.onerror=()=>reject(tx.error??request.error);
      tx.onabort=()=>reject(tx.error??request.error??new Error("The recovery operation was interrupted."));
    });
  }finally{database.close();}
}

export function estimatedBytes(snapshot:SessionSnapshot){
  const visited=new Set<object>();
  function size(value:unknown):number{
    if(typeof value==="string")return new TextEncoder().encode(value).byteLength;
    if(!value||typeof value!=="object")return 8;
    if(visited.has(value))return 0;
    visited.add(value);
    if(value instanceof Blob)return value.size;
    return Object.entries(value).reduce((sum,[key,entry])=>sum+key.length+size(entry),0);
  }
  return size(snapshot);
}

export function validateSession(input:unknown):SavedSession{
  const stored=input as Partial<StoredSession>|null;
  const snapshot=decodeSnapshot(stored?.snapshot);
  const session=stored&&snapshot&&typeof snapshot==="object"
    ?{...stored,...snapshot as Partial<SessionSnapshot>}:null;
  if(!session||session.version!==1||typeof session.id!=="string"||!(session.file instanceof Blob)||
    !session.file.size||!session.edits||typeof session.edits!=="object"||!session.view)throw new Error("This session is incomplete or uses an unsupported version.");
  for(const entry of Object.values(session.edits)){
    if(!entry||!Array.isArray(entry.objects))throw new Error("A saved editing record is damaged.");
    if(entry.plan?.pages.some((page)=>page.sourceId!=="blank"&&page.sourceId!==entry.plan!.mainId&&!(page.source instanceof Blob))){
      throw new Error("A source PDF is missing from this saved session.");
    }
    if(entry.objects.some((item)=>"image" in item&&!(item.image instanceof Blob)))throw new Error("An image is missing from this saved session.");
  }
  if(!(session.file instanceof File))throw new Error("This browser did not restore the original file information.");
  return session as SavedSession;
}

export async function listSessions(){
  const rows=await transaction("readonly",(_,catalog)=>catalog.getAll());
  return (rows as SessionInfo[]).sort((a,b)=>(b.modified??0)-(a.modified??0));
}

export async function loadSession(info:SessionInfo){
  const record=await transaction("readonly",(store)=>store.get(info.id));
  if(!record)throw new Error("This saved session is no longer available.");
  return validateSession({...record,...info});
}

interface StoredAsset {asset:"blob"|"file";type:string;bytes:ArrayBuffer;name?:string;lastModified?:number}

async function encodeSnapshot(snapshot:SessionSnapshot){
  const seen=new Map<Blob,Promise<StoredAsset>>();
  async function encode(value:unknown):Promise<unknown>{
    if(value instanceof Blob){
      const existing=seen.get(value);
      if(existing)return existing;
      const encoded=value.arrayBuffer().then((bytes):StoredAsset=>value instanceof File
        ?{asset:"file",type:value.type,bytes,name:value.name,lastModified:value.lastModified}
        :{asset:"blob",type:value.type,bytes});
      seen.set(value,encoded);
      return encoded;
    }
    if(Array.isArray(value))return Promise.all(value.map(encode));
    if(!value||typeof value!=="object")return value;
    return Object.fromEntries(await Promise.all(Object.entries(value).map(async([key,entry])=>[key,await encode(entry)])));
  }
  return encode(snapshot);
}

function decodeSnapshot(snapshot:unknown){
  const seen=new Map<ArrayBuffer,Blob>();
  function decode(value:unknown):unknown{
    if(Array.isArray(value))return value.map(decode);
    if(!value||typeof value!=="object")return value;
    const asset=value as Partial<StoredAsset>;
    if((asset.asset==="file"||asset.asset==="blob")&&asset.bytes instanceof ArrayBuffer){
      const existing=seen.get(asset.bytes);
      if(existing)return existing;
      const decoded=asset.asset==="file"&&typeof asset.name==="string"
        ?new File([asset.bytes],asset.name,{type:asset.type,lastModified:asset.lastModified})
        :new Blob([asset.bytes],{type:asset.type});
      seen.set(asset.bytes,decoded);
      return decoded;
    }
    return Object.fromEntries(Object.entries(value).map(([key,entry])=>[key,decode(entry)]));
  }
  return decode(snapshot);
}

export async function saveSession(snapshot:SessionSnapshot,name:string){
  const record:StoredSession={snapshot:await encodeSnapshot(snapshot),id:crypto.randomUUID(),
    name:name.trim()||snapshot.file.name,version:1,modified:Date.now(),bytes:estimatedBytes(snapshot)};
  await transaction("readwrite",(store,catalog)=>{
    store.put(record);
    return catalog.put(sessionInfo(record));
  });
}

export async function renameSession(info:SessionInfo,name:string){
  if(!name.trim())throw new Error("Enter a session name.");
  const database=await connect();
  try{
    await new Promise<void>((resolve,reject)=>{
      const tx=database.transaction(CATALOG,"readwrite");
      const catalog=tx.objectStore(CATALOG);
      const lookup=catalog.get(info.id);
      lookup.onsuccess=()=>{
        if(!lookup.result){tx.abort();return;}
        catalog.put({...lookup.result,name:name.trim(),modified:Date.now()});
      };
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(tx.error??new Error("This saved session is no longer available."));
    });
  }finally{database.close();}
}
export const deleteSession=(id:string)=>transaction("readwrite",(store,catalog)=>{
  store.delete(id);
  return catalog.delete(id);
});
export const deleteAllSessions=()=>transaction("readwrite",(store,catalog)=>{
  store.clear();
  return catalog.clear();
});
export function recoveryError(cause:unknown){
  if(cause instanceof DOMException&&cause.name==="QuotaExceededError")return "Browser storage is full. Remove older sessions or continue in memory.";
  if(cause instanceof DOMException&&["SecurityError","InvalidStateError"].includes(cause.name))return "This browser profile does not allow recovery storage.";
  return cause instanceof Error?cause.message:"Browser recovery storage is unavailable.";
}

