import { test } from "node:test";
import assert from "node:assert/strict";
import { blankPage,cropMargins,displayPoint,movePages,parseRanges,sourcePages,visibleSize,PAGE_PLAN } from "../../lib/management/pages.ts";
import { addObject,applyPagePlan,history,resetEditor,useEditing } from "../../stores/editing.ts";
import { newText } from "../../lib/editing/model.ts";

test("page range parsing rejects empty, reversed, out-of-range and overlapping groups",()=>{
  assert.deepEqual(parseRanges("1-3, 5, 8-9",9),[[1,2,3],[5],[8,9]]);
  for(const value of ["","2-1","0","1-11","1-4, 4","2,,3","1-9007199254740999"])
    assert.throws(()=>parseRanges(value,10));
});

test("crop margins use displayed axes and nonzero origins at all four rotations",()=>{
  const page={...blankPage(600,800),crop:{x:20,y:30,width:500,height:700}};
  const m={left:10,right:20,top:30,bottom:40};
  const expected=[
    {x:30,y:70,width:470,height:630},{x:50,y:40,width:430,height:670},
    {x:40,y:60,width:470,height:630},{x:60,y:50,width:430,height:670},
  ];
  for(const [index,rotation] of [0,90,180,270].entries()){
    const target={...page,rotation};
    assert.deepEqual(cropMargins(target,m),expected[index]);
    assert.equal(visibleSize(target).width,rotation%180?700:500);
  }
  assert.deepEqual(displayPoint({...page,rotation:270},25,35),{x:485,y:705});
});

test("page history retains distinct working IDs and independently duplicates edits",()=>{
  resetEditor("");
  const pages=sourcePages({restriction:"",pages:[0,1,2].map((i)=>({...blankPage(400,500),reference:`${i+10}:0`}))},"main");
  const text=newText({x:50,y:400,width:170,height:30,angle:0});
  addObject(pages[1].id,1,text);
  const moved=movePages(pages,new Set([pages[1].id,pages[2].id]),0);
  assert.deepEqual(moved.map(({id})=>id),[pages[1].id,pages[2].id,pages[0].id]);
  applyPagePlan({mainId:"main",pages:moved});
  const copy={...moved[0],id:"unique-copy",rotation:90};
  applyPagePlan({mainId:"main",pages:[moved[0],copy,...moved.slice(1)]},{[copy.id]:moved[0].id});
  let state=useEditing.getState();
  assert.equal(state.current[copy.id].objects[0].text,text.text);
  assert.notEqual(state.current[copy.id].objects[0].id,text.id);
  assert.equal(state.current[copy.id].rotation,90);
  applyPagePlan({mainId:"main",pages:[copy,...moved.slice(1)]});
  assert.equal(useEditing.getState().current[moved[0].id],undefined);
  history("undo");
  assert.equal(useEditing.getState().current[moved[0].id].objects[0].id,text.id);
  history("undo");
  assert.equal(useEditing.getState().current[copy.id],undefined);
  history("undo");
  state=useEditing.getState();
  assert.equal(state.current[PAGE_PLAN],undefined);
  assert.equal(state.current[pages[1].id].index,1);
});

