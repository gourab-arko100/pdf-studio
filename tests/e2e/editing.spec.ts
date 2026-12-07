import { test, expect, type Page } from "@playwright/test";
import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { readFile, writeFile } from "node:fs/promises";

async function documentFixture() {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Original title");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const portrait = pdf.addPage([500, 640]);
  portrait.setCropBox(20, 30, 460, 570);
  portrait.drawText("Source vector text", { x: 70, y: 500, font, size: 26 });
  portrait.drawRectangle({ x: 65, y: 150, width: 300, height: 110, color: rgb(0.12, 0.45, 0.71) });
  const rotated = pdf.addPage([620, 480]);
  rotated.setRotation(degrees(90));
  rotated.setCropBox(13, 39, 580, 410);
  rotated.drawText("Rotated source", { x: 90, y: 220, font, size: 24 });
  return Buffer.from(await pdf.save());
}

async function open(page: Page, buffer: Buffer, name = "original.pdf") {
  await page.getByLabel("Choose a PDF file").setInputFiles({ mimeType: "application/pdf", name, buffer });
  await expect(page.getByRole("status").filter({ hasText: /^Ready$/ })).toBeVisible();
}
const overlay = (page: Page, number = 1) => page.locator(`[data-edit-page="${number}"]`);

async function point(page: Page, x: number, y: number, number = 1) {
  const layer = overlay(page, number);
  await expect(layer).toBeVisible();
  const box = (await layer.boundingBox())!;
  return { x: box.x + box.width * x, y: box.y + box.height * y };
}

async function clickPoint(page: Page, x: number, y: number, number = 1) {
  const place = await point(page, x, y, number);
  await page.mouse.click(place.x, place.y);
}

async function editField(page: Page, label: string, value: string) {
  const field = page.getByLabel(label, { exact: true });
  await field.fill(value);
  await field.press("Tab");
}

async function download(page: Page, label: string, submit?: string) {
  const received = page.waitForEvent("download");
  await page.getByRole("button", { name: label, exact: true }).click();
  if (submit) await page.getByRole("button", { name: submit, exact: true }).click();
  const saved = await received;
  return { bytes: await readFile((await saved.path())!), name: saved.suggestedFilename() };
}

test.use({ viewport: { width: 1350, height: 940 }, deviceScaleFactor: 2 });
test.beforeEach(async ({ page }) => { await page.goto("/"); });

test("edits text and a cover, preserves geometry and vectors, and matches preview placement after export", async ({ page }, testInfo) => {
  const initial = await documentFixture();
  await open(page, initial);
  await page.getByRole("button", { name: "Fit to page", exact: true }).click();
  await page.getByRole("button", { name: "Add text", exact: true }).click();
  await clickPoint(page, .22, .37);
  await expect(page.getByRole("complementary", { name: "Object properties" })).toBeVisible();
  await editField(page, "Text", "Edited paragraph\nSecond line");
  await page.getByLabel("Font family").selectOption("Serif");
  await page.getByLabel("Bold", { exact: true }).check();
  await editField(page, "Font size", "24");
  await editField(page, "Width", "220");
  const group = overlay(page).locator('[data-edit-object="text"]');
  await expect(group.getByText("Edited paragraph")).toBeVisible();
  const handle = (await group.locator('[data-handle="resize"]').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 35, handle.y + handle.height / 2 + 14, { steps: 5 });
  await page.mouse.up();
  expect(Number(await page.getByLabel("Width", { exact: true }).inputValue())).toBeGreaterThan(225);
  const geometry = await group.getAttribute("transform");

  await page.locator(".viewer-scroll").focus();
  await page.keyboard.press("Shift+ArrowRight");
  await expect(group).not.toHaveAttribute("transform", geometry!);
  const moved = await group.getAttribute("transform");
  await page.getByRole("button", { name: "Duplicate object" }).click();
  await expect(overlay(page).locator('[data-edit-object="text"]')).toHaveCount(2);
  await page.getByRole("button", { name: "Send backward" }).click();
  await page.getByRole("button", { name: "Undo edit" }).click();
  await page.getByRole("button", { name: "Undo edit" }).click();
  await expect(group).toHaveCount(1);
  await expect(group).toHaveAttribute("transform", moved!);
  await page.getByRole("button", { name: "Redo edit" }).click();
  await expect(group).toHaveCount(2);
  await page.getByRole("button", { name: "Undo edit" }).click();

  await page.getByRole("button", { name: "Whiteout", exact: true }).click();
  const start = await point(page, .22, .64);
  const end = await point(page, .42, .72);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
  await expect(overlay(page).locator('[data-edit-object="whiteout"]')).toHaveCount(1);

  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await page.getByRole("button", { name: "Switch to single-page view" }).click();
  await page.getByRole("button", { name: "Fit to page", exact: true }).click();
  await page.getByRole("button", { name: "Add text", exact: true }).click();
  await clickPoint(page, .21, .26, 2);
  await editField(page, "Text", "Rotated overlay");
  const rotated = overlay(page, 2).locator('[data-edit-object="text"]');
  await expect(rotated.getByText("Rotated overlay")).toBeVisible();
  const rotatedMatrix = await rotated.getAttribute("transform");
  await page.getByLabel("Zoom level").selectOption("1");
  await expect(rotated).toHaveAttribute("transform", rotatedMatrix!);
  await page.getByRole("button", { name: "Fit to page", exact: true }).click();
  const preview = await rotated.locator("text").boundingBox();
  const layer = await overlay(page, 2).boundingBox();
  const relative = (preview!.x - layer!.x) / layer!.width;

  const original = await download(page, "Download original PDF");
  expect(original.bytes).toEqual(initial);
  await page.getByRole("button", { name: "Download edited PDF", exact: true }).click();
  await expect(page.getByRole("dialog").getByLabel("Filename")).toHaveValue("original-edited.pdf");
  await page.getByRole("dialog").getByLabel("Filename").fill("inspection");
  const edited = await download(page, "Export PDF");
  expect(edited.name).toBe("inspection.pdf");
  await writeFile(testInfo.outputPath("mixed-page-export.pdf"), edited.bytes);
  const parsed = await PDFDocument.load(edited.bytes);
  expect(parsed.getTitle()).toBe("Original title");
  expect(parsed.getPageCount()).toBe(2);
  expect(parsed.getPage(0).getCropBox()).toEqual({ x: 20, y: 30, width: 460, height: 570 });
  expect(parsed.getPage(1).getRotation().angle).toBe(90);
  expect(parsed.getPage(1).getCropBox()).toEqual({ x: 13, y: 39, width: 580, height: 410 });

  await open(page, edited.bytes, edited.name);
  await page.getByRole("button", { name: "Fit to page", exact: true }).click();
  const first = page.locator('.pdfViewer [data-page-number="1"] .textLayer');
  await expect(first).toContainText("Source vector text");
  await expect(first).toContainText("Edited paragraph");
  await expect(first).toContainText("Second line");
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await page.getByRole("button", { name: "Switch to single-page view" }).click();
  await page.getByRole("button", { name: "Fit to page", exact: true }).click();
  const second = page.locator('.pdfViewer [data-page-number="2"] .textLayer');
  await expect(second).toContainText("Rotated source");
  // PDF.js can append a repeated DOM text run during rapid fit/view changes.
  const actual = second.getByText("Rotated overlay", { exact: true }).first();
  await expect(actual).toBeVisible();
  const actualBox = (await actual.boundingBox())!;
  const after = (await overlay(page, 2).boundingBox())!;
  expect(Math.abs((actualBox.x - after.x) / after.width - relative)).toBeLessThan(.025);
  const count = await page.evaluate(async (bytes) => {
    const engine = (globalThis as typeof globalThis & { pdfjsLib: typeof import("pdfjs-dist") }).pdfjsLib;
    const task = engine.getDocument({ data: Uint8Array.from(bytes), standardFontDataUrl: "/pdf-engine/standard_fonts/" });
    try {
      const page = await (await task.promise).getPage(2);
      const { items } = await page.getTextContent();
      return items.filter((item) => "str" in item && item.str === "Rotated overlay").length;
    } finally { await task.destroy(); }
  }, [...edited.bytes]);
  expect(count).toBe(1);
});

test("finds a replacement region and keeps original text extractable; embeds transparent image", async ({ page }, testInfo) => {
  await open(page, await documentFixture());
  await page.getByRole("button", { name: "Fit to page", exact: true }).click();
  await page.getByRole("button", { name: "Visual text replacement" }).click();
  const target = page.locator('.textLayer span[role="presentation"]').filter({ hasText: "Source vector text" }).first();
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(overlay(page).locator(".detected-text")).toBeVisible();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByText("Extracted text", { exact: true })).toBeVisible();
  await editField(page, "Replacement text", "Visual cover");
  await expect(overlay(page).locator('[data-edit-object="replace"]')).toContainText("Visual cover");
  const contents = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 30; canvas.height = 30;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#f00000";
    ctx.fillRect(1, 1, 14, 14);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add image" }).click();
  await (await chooser).setFiles({ name: "alpha.png", mimeType: "image/png", buffer: Buffer.from(contents, "base64") });
  await expect(page.getByText("Click a page to place the image.")).toBeVisible();
  await clickPoint(page, .33, .65);
  const image = overlay(page).locator('[data-edit-object="image"]');
  await expect(image.locator("image")).toBeAttached();
  await editField(page, "Width", "90");
  await expect(page.getByLabel("Height", { exact: true })).toHaveValue("90");
  await editField(page, "Rotation °", "30");
  await editField(page, "Opacity %", "72");
  const pixels = await image.evaluate((node) => {
    const group = node as unknown as SVGGElement;
    const matrix = group.transform.baseVal.getItem(0).matrix;
    const viewBox = group.ownerSVGElement!.viewBox.baseVal;
    return [[12, 12], [55, 38]].map(([x, y]) => {
      const point = new DOMPoint(x, y).matrixTransform(matrix);
      return [point.x / viewBox.width, point.y / viewBox.height];
    });
  });
  await page.getByRole("button", { name: "Download edited PDF" }).click();
  const edited = await download(page, "Export PDF");
  const parsed = await PDFDocument.load(edited.bytes);
  await writeFile(testInfo.outputPath("replacement-and-image-export.pdf"), edited.bytes);
  const raw = parsed.context.enumerateIndirectObjects().map(([, object]) => object instanceof Object ? object.toString() : "").join("\n");
  expect(raw).toContain("/SMask");
  expect(raw).toContain("/Subtype /Image");
  await open(page, edited.bytes, edited.name);
  const text = page.locator('.pdfViewer [data-page-number="1"] .textLayer');
  await expect(text).toContainText("Source vector text");
  await expect(text).toContainText("Visual cover");
  const canvas = page.locator('.pdfViewer [data-page-number="1"] .canvasWrapper canvas').first();
  const sampled = await canvas.evaluate((node, points) => {
    const surface = node as HTMLCanvasElement;
    return points.map(([x, y]) => Array.from(surface.getContext("2d")!.getImageData(
      Math.floor(surface.width * x), Math.floor(surface.height * y), 1, 1,
    ).data));
  }, pixels);
  expect(sampled[0][0]).toBeGreaterThan(140);
  expect(sampled[0][2]).toBeLessThan(100);
  expect(sampled[1][0]).toBeLessThan(45);
  expect(sampled[1][2]).toBeGreaterThan(160);
});

test("handles unsupported glyphs, unsaved-change cancellation and replacement on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 810 });
  const pdf = await documentFixture();
  await open(page, pdf);
  await page.getByRole("button", { name: "Fit to page", exact: true }).click();
  await page.getByRole("button", { name: "Add text", exact: true }).click();
  await clickPoint(page, .2, .28);
  await editField(page, "Text", "বাংলা");
  await expect(overlay(page).getByText("Unsupported characters")).toBeVisible();
  await page.getByRole("button", { name: "Download edited PDF" }).click();
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("unsupported characters");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(page.getByText("Unsaved edits", { exact: true })).toBeVisible();
  const rejected = page.waitForEvent("dialog");
  const attempt = page.getByLabel("Choose a PDF file").setInputFiles({ mimeType: "application/pdf", name: "next.pdf", buffer: pdf });
  await (await rejected).dismiss();
  await attempt;
  await expect(page.getByText("original.pdf", { exact: true })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await open(page, pdf, "next.pdf");
  await expect(page.getByText("next.pdf", { exact: true })).toBeVisible();
  await expect(page.locator("[data-edit-object]")).toHaveCount(0);
});

test("retains the original download and blocks edits for a password-protected PDF", async ({ page }) => {
  const contents = await readFile("tests/fixtures/password.pdf");
  const picking = page.getByLabel("Choose a PDF file").setInputFiles({ mimeType: "application/pdf", name: "locked.pdf", buffer: contents });
  await picking;
  await page.getByLabel("PDF password").fill("studio-fixture");
  await page.getByRole("button", { name: "Unlock PDF" }).click();
  await expect(page.getByText(/encrypted PDF is available for viewing only/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add text", exact: true })).toBeDisabled();
  expect((await download(page, "Download original PDF")).bytes).toEqual(contents);
});


test("rejects a malformed image and exports local JPEG and WebP insertions", async ({ page }) => {
  await open(page, await documentFixture());
  await page.getByRole("button", { name: "Fit to page", exact: true }).click();
  const add = page.getByRole("button", { name: "Add image" });
  async function choose(name: string, mimeType: string, buffer: Buffer) {
    const selection = page.waitForEvent("filechooser");
    await add.click();
    await (await selection).setFiles({ name, mimeType, buffer });
  }
  await choose("bad.png", "image/png", Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await expect(page.getByText("This image could not be decoded.", { exact: false })).toBeVisible();
  const images = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 42;
    canvas.height = 36;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#254bae";
    context.fillRect(2, 2, 30, 18);
    return [canvas.toDataURL("image/jpeg"), canvas.toDataURL("image/webp")];
  });
  for (const [index, extension] of ["jpeg", "webp"].entries()) {
    const data = images[index];
    expect(data).toContain("data:image/" + extension + ";");
    await choose("sample." + extension, "image/" + extension, Buffer.from(data.split(",")[1], "base64"));
    await expect(page.getByText("Click a page to place the image.")).toBeVisible();
    await clickPoint(page, .23 + index * .17, .43);
    await expect(overlay(page).locator('[data-edit-object="image"] image')).toHaveCount(index + 1);
  }
  await page.getByRole("button", { name: "Download edited PDF" }).click();
  const result = await download(page, "Export PDF");
  const bytes = await PDFDocument.load(result.bytes);
  const raw = bytes.context.enumerateIndirectObjects().map(([, object]) => object.toString()).join("\n");
  expect(raw).toContain("/DCTDecode");
  expect(raw.match(/\/Subtype \/Image/g)?.length).toBeGreaterThanOrEqual(2);
});
