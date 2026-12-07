import { test } from "node:test";
import assert from "node:assert/strict";
import { findLocal } from "../../lib/intelligence/matches.ts";
import { estimatedBytes,recoveryError,validateSession } from "../../lib/intelligence/sessions.ts";
import { putRecognition,applyPagePlan,history,resetEditor,useEditing } from "../../stores/editing.ts";
import { blankPage } from "../../lib/management/pages.ts";

test("whole-word search handles Bengali combining marks and follows the current page order",()=>{
  const frame={x:10,y:30,width:20,height:10,angle:90};
  const page=(id,index,text)=>({index,rotation:90,objects:[],ocr:{id,existingText:false,language:"ben",confidence:92,lines:[{id,text,frame}]}});
  const edits={a:page("a",0,"বাংলা ভাষা"),b:page("b",1,"বাংলা বই"),c:page("c",2,"বাংলাদেশ")};
  const plan={mainId:"one",pages:[{id:"b"},{id:"a"},{id:"c"}]};
  assert.deepEqual(findLocal(edits,plan,"ocr","বাংলা",false,true).map(({page})=>page),["b","a"]);
});

test("OCR records survive rotation and duplication with reversible page identities",()=>{
  resetEditor("");
  const first={...blankPage(100,200),id:"a"};
  const line={id:"line",text:"Scanned",confidence:90,frame:{x:25,y:50,width:35,height:12,angle:0},block:0,paragraph:0,words:[]};
  putRecognition([{page:{id:"a",language:"eng",confidence:90,existingText:false,lines:[line]},index:0,rotation:0}]);
  const duplicate={...first,id:"b",rotation:90};
  applyPagePlan({mainId:"source",pages:[duplicate,first]},{b:"a"});
  assert.equal(useEditing.getState().current.b.ocr.id,"b");
  assert.deepEqual(useEditing.getState().current.b.ocr.lines[0].frame,line.frame);
  history("undo");
  assert.equal(useEditing.getState().current.b,undefined);
  assert.equal(useEditing.getState().current.a.ocr.lines[0].text,"Scanned");
});

test("session estimates share Blob references and report quota and corrupt records",()=>{
  const pdf=new File(["%PDF test fixture"],"test.pdf");
  const metadata={file:pdf,edits:{},view:{page:1,zoom:"page-fit",single:false,thumbnails:true}};
  const simple=estimatedBytes(metadata);
  assert.ok(estimatedBytes({...metadata,duplicate:pdf})-simple<pdf.size);
  assert.match(recoveryError(new DOMException("over","QuotaExceededError")),/storage is full/);
  assert.throws(()=>validateSession({version:8}),/unsupported version/);
});

