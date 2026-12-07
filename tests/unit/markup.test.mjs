import { test } from "node:test";
import assert from "node:assert/strict";
import { vectorPath, strokePath } from "../../lib/editing/markup.ts";
import { addBatch, duplicateSelection, history, removeSelection, resetEditor, selectObject, useEditing } from "../../stores/editing.ts";
import { newText } from "../../lib/editing/model.ts";

test("multiline marks retain each line geometry and arrows end at the supplied point", () => {
  const lines = [{x:.1,y:.1,width:.7,height:.2},{x:.05,y:.65,width:.4,height:.2}];
  assert.match(vectorPath("highlight",{width:100,height:100},[],lines,0), /M 10 10 h 70 v 20 h -70 Z M 5 65 h 40/);
  assert.match(vectorPath("underline",{width:100,height:100},[],lines,2), /M 10 28\.2 h 70/);
  assert.match(vectorPath("arrow",{width:120,height:40},[{x:0,y:1},{x:1,y:0}],[],2), /^M 0 40 L 120 0 M /);
  assert.equal(strokePath([{x:0,y:0},{x:5,y:5},{x:10,y:1}]),"M 0 0 Q 5 5 7.5 3 L 10 1");
});

test("multi-page application and same-page multi-selection preserve atomic undo", () => {
  resetEditor("");
  const a=newText({x:20,y:70,width:110,height:30,angle:0});
  const b=newText({...a,x:230});
  const c=newText({...a,angle:90});
  addBatch({a:{index:0,rotation:0,objects:[a,b]},b:{index:1,rotation:90,objects:[c]}});
  assert.equal(useEditing.getState().past.length,1);
  history("undo");
  assert.equal(Object.keys(useEditing.getState().current).length,0);
  history("redo");
  selectObject({page:"a",id:a.id});
  selectObject({page:"a",id:b.id},true);
  duplicateSelection();
  assert.equal(useEditing.getState().current.a.objects.length,4);
  removeSelection();
  assert.equal(useEditing.getState().current.a.objects.length,2);
  history("undo");
  assert.equal(useEditing.getState().current.a.objects.length,4);
});

