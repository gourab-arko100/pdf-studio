import assert from "node:assert/strict";
import { test } from "node:test";
import { fileSize, pdfDate, validatePdf } from "../../lib/pdf/files.ts";
import { pageGeometry, stablePageId } from "../../lib/pdf/geometry.ts";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument } from "pdf-lib";

test("validates signature independently of filename and MIME type", async () => {
  await validatePdf(new File(["\n%PDF-1.7\n"], "document", { type: "application/octet-stream" }));
  await assert.rejects(validatePdf(new File([], "empty.pdf")), /empty/);
  await assert.rejects(validatePdf(new File(["not a document"], "fake.pdf")), /valid PDF header/);
});

test("formats available file metadata without inventing unavailable fields", () => {
  assert.equal(fileSize(1024), "1.0 KB");
  assert.equal(fileSize(1024 ** 2), "1.0 MB");
  assert.equal(pdfDate("D:20260710140305+06'00'"), "2026-07-10");
  assert.equal(pdfDate(undefined), undefined);
});

test("round-trips PDF user coordinates at every right-angle rotation and multiple scales", async (t) => {
  const input = await PDFDocument.create();
  input.addPage([440, 700]).setCropBox(18, 40, 400, 600);
  const task = getDocument({ data: await input.save() });
  t.after(() => task.destroy());
  const page = await (await task.promise).getPage(1);
  for (const rotation of [0, 90, 180, 270]) for (const scale of [0.25, 1, 4]) {
    const { toCss, toDocument } = pageGeometry(page, scale, rotation);
    const [x, y] = toDocument(...toCss(98, 156));
    assert.ok(Math.abs(x - 98) < 1e-8 && Math.abs(y - 156) < 1e-8);
  }
  assert.equal(stablePageId("document", { ref: { num: 20, gen: 0 }, pageNumber: 5 }), "document:20:0");
  assert.equal(stablePageId("document", { ref: { num: 20, gen: 0 }, pageNumber: 1 }), "document:20:0");
});

