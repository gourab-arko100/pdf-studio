import assert from "node:assert/strict";
import { test } from "node:test";
import { localToPage, newText, pageToLocal } from "../../lib/editing/model.ts";
import { addObject, duplicateSelection, flushDraft, history, isDirty, removeSelection, reorderSelection,
  resetEditor, selectedObject, useEditing } from "../../stores/editing.ts";

test("object axes round-trip for arbitrary rotation and nonzero origins", () => {
  const frame = { x: 140, y: 412, width: 123, height: 52, angle: 117 };
  const result = pageToLocal(frame, localToPage(frame, 24, 39));
  assert.ok(Math.abs(result.x - 24) < 1e-12);
  assert.ok(Math.abs(result.y - 39) < 1e-12);
});

test("history groups previews and restores object geometry, ordering, and deletion", () => {
  resetEditor("");
  const text = newText({ x: 25, y: 43, width: 140, height: 20, angle: 90 });
  addObject("page-A", 0, text);
  for (const width of [180, 200, 230]) {
    useEditing.setState({ draft: { ...text, width } });
  }
  assert.equal(useEditing.getState().past.length, 1);
  flushDraft();
  assert.equal(useEditing.getState().past.length, 2);
  assert.equal(selectedObject(useEditing.getState()).width, 230);
  duplicateSelection();
  const duplicate = selectedObject(useEditing.getState()).id;
  reorderSelection(-1);
  assert.equal(useEditing.getState().current["page-A"].objects[0].id, duplicate);
  removeSelection();
  assert.equal(useEditing.getState().current["page-A"].objects.length, 1);
  history("undo");
  assert.equal(useEditing.getState().current["page-A"].objects.length, 2);
  history("redo");
  assert.equal(useEditing.getState().current["page-A"].objects.length, 1);
  assert.equal(isDirty(useEditing.getState()), true);
  useEditing.setState({ saved: useEditing.getState().current });
  assert.equal(isDirty(useEditing.getState()), false);
  resetEditor("view only");
  addObject("page-A", 0, text);
  assert.equal(isDirty(useEditing.getState()), false);
});

