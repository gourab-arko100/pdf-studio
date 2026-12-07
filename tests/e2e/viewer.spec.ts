import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { PDFDocument, StandardFonts, degrees } from "pdf-lib";

async function fixture(count: number, imageOnly = false) {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Phase 1 test");
  pdf.setAuthor("PDF Studio tests");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const image = await pdf.embedPng("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEDsAAAAASUVORK5CYII=");
  for (let index = 0; index < count; index++) {
    const page = pdf.addPage(index % 2 ? [750, 433] : [432, 576]);
    if (index % 3 === 2) page.setRotation(degrees(90));
    if (!imageOnly) page.drawText(`Local orbit page ${index + 1}`, { x: 28, y: 320, size: 23, font });
    if (imageOnly || index === 0) page.drawImage(image, { x: 28, y: 90, width: 70, height: 70 });
  }
  return Buffer.from(await pdf.save());
}

async function open(page: Page, buffer: Buffer, name = "sample.pdf") {
  await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "application/pdf", buffer });
}

async function ready(page: Page) {
  await expect(page.getByRole("status").filter({ hasText: /^Ready$/ })).toBeVisible({ timeout: 20_000 });
}

test.beforeEach(async ({ page }) => { await page.goto("/"); });

test("opens a mixed PDF in a real worker, aligns the text, searches, navigates, and downloads identical bytes", async ({ page }) => {
  const offOrigin: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => { if (!request.url().startsWith("http://127.0.0.1:4173/") && /^https?:/.test(request.url())) offOrigin.push(request.url()); });
  page.on("pageerror", (error) => errors.push(error.message));
  const worker = page.waitForEvent("worker", { predicate: (value) => value.url().endsWith("pdf.worker.min.mjs") });
  const bytes = await fixture(3);
  await open(page, bytes);
  await worker;
  await ready(page);
  await expect(page.getByText("Page 1 of 3", { exact: true })).toBeVisible();
  const rendered = page.locator('.pdfViewer .page[data-page-number="1"]');
  const text = rendered.locator(".textLayer span").filter({ hasText: "Local orbit page 1" });
  await expect(text).toBeVisible();
  const [pageBox, textBox, canvas] = await Promise.all([
    rendered.boundingBox(), text.boundingBox(),
    rendered.locator(".canvasWrapper canvas").first().boundingBox(),
  ]);
  expect(textBox!.x - pageBox!.x).toBeGreaterThan(25);
  expect(textBox!.y - pageBox!.y).toBeGreaterThan(200);
  expect(canvas!.width / canvas!.height).toBeCloseTo(432 / 576, 1);
  await page.getByRole("button", { name: "Search document" }).click();
  await page.getByRole("textbox", { name: "Search text" }).fill("orbit");
  await expect(page.getByText(/\d of 3/).filter({ hasNotText: "Page" })).toBeVisible();
  await expect(page.locator(".highlight.selected").first()).toBeVisible();
  await page.getByRole("button", { name: "Next match" }).click();
  await expect(page.getByText("2 of 3", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close search" }).click();

  const pageNumber = page.getByRole("textbox", { name: "Page number" });
  await pageNumber.fill("999");
  await pageNumber.press("Enter");
  await expect(page.getByText("Enter a page number between 1 and 3.")).toBeVisible();
  await pageNumber.fill("3");
  await pageNumber.press("Enter");
  await expect(page.getByRole("button", { name: "Go to page 3" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Switch to single-page view" }).click();
  await expect(page.locator(".pdfViewer .page")).toHaveCount(1);
  await page.getByLabel("Zoom level").selectOption("2");
  await expect(page.locator(".status-bar")).toContainText("200%");
  await page.getByRole("button", { name: "Fit to page" }).click();
  await expect(page.getByLabel("Zoom level")).toHaveValue("page-fit");
  await page.getByRole("button", { name: "Document information" }).click();
  await expect(page.getByText("PDF Studio tests")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download original PDF" }).click();
  const saved = await download;
  expect(await readFile((await saved.path())!)).toEqual(bytes);
  expect(offOrigin).toEqual([]);
  expect(errors).toEqual([]);
});

test("validates dropped files, replaces a PDF, closes it, and persists the theme", async ({ page }) => {
  await open(page, Buffer.from("invalid"));
  await expect(page.getByRole("alert").filter({ hasText: "valid PDF header" })).toBeVisible();
  const bytes = await fixture(1, true);
  await page.getByRole("heading", { name: "Drop your PDF here" }).dispatchEvent("drop", {
    dataTransfer: await page.evaluateHandle((data) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(data)], "scan.pdf", { type: "application/pdf" }));
      return transfer;
    }, [...bytes]),
  });
  await ready(page);
  await expect(page.locator(".canvasWrapper canvas")).toBeVisible();
  await page.getByRole("button", { name: "Search document" }).click();
  await page.getByRole("textbox", { name: "Search text" }).fill("orbit");
  await expect(page.getByText("No matches", { exact: true })).toBeVisible();
  await open(page, await fixture(220), "large.pdf");
  await ready(page);
  await expect(page.getByText("Page 1 of 220", { exact: true })).toBeVisible();
  expect(await page.locator(".pdfViewer .canvasWrapper canvas").count()).toBeLessThan(15);
  await expect(page.getByRole("button", { name: "Later pages" })).toBeAttached();
  await page.getByRole("button", { name: "Close document" }).click();
  await expect(page.locator(".pdfViewer canvas")).toHaveCount(0);
  await expect(page.getByText("Open a PDF to get started")).toBeVisible();
  await open(page, Buffer.from("%PDF-1.7\nbad data"), "corrupt.pdf");
  await expect(page.getByRole("heading", { name: "Couldn’t open this PDF" })).toBeVisible();
  await page.getByRole("button", { name: "Toggle theme" }).click();
  const theme = await page.locator("html").getAttribute("data-theme");
  expect(theme).toMatch(/light|dark/);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme!);
});

test("keeps the mobile interface within the viewport and handles keyboard navigation", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 750 });
  await open(page, await fixture(2));
  await ready(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.locator(".viewer-scroll").focus();
  await page.keyboard.press("PageDown");
  await expect(page.getByText("Page 2 of 2", { exact: true })).toBeVisible();
  await page.keyboard.press("Control+f");
  await expect(page.getByRole("textbox", { name: "Search text" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Search text" })).toHaveCount(0);
});


test("prompts for PDF passwords, allows retry, and renders after unlocking", async ({ page }) => {
  await open(page, await readFile("tests/fixtures/password.pdf"), "protected.pdf");
  const password = page.getByLabel("PDF password");
  await expect(password).toBeVisible();
  await password.fill("incorrect");
  await page.getByRole("button", { name: "Unlock PDF" }).click();
  await expect(page.getByText("That password didn’t work. Try again.")).toBeVisible();
  await password.fill("studio-fixture");
  await page.getByRole("button", { name: "Unlock PDF" }).click();
  await ready(page);
  await expect(page.locator(".canvasWrapper canvas")).toBeVisible();
});

test("renders embedded Bengali text and finds an exact phrase", async ({ page, context }) => {
  test.skip(process.platform !== "win32", "This fixture uses the Windows Nirmala UI font.");
  const typesetter = await context.newPage();
  const phrase = "বাংলা ভাষা";
  await typesetter.setContent('<meta charset="utf-8"><p style="font: 32px Nirmala UI">' + phrase + '</p>');
  const bytes = await typesetter.pdf();
  await typesetter.close();
  await open(page, bytes, "bengali.pdf");
  await ready(page);
  await expect(page.locator(".textLayer")).toContainText(phrase);
  await page.getByRole("button", { name: "Search document" }).click();
  await page.getByRole("textbox", { name: "Search text" }).fill(phrase);
  await expect(page.getByText("1 of 1", { exact: true })).toBeVisible();
});

test("copies selectable text, toggles fullscreen, and releases the worker on close", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const workerStarted = page.waitForEvent("worker", { predicate: (value) => value.url().endsWith("pdf.worker.min.mjs") });
  await open(page, await fixture(1));
  const worker = await workerStarted;
  await ready(page);
  const text = page.locator(".textLayer span").filter({ hasText: "Local orbit page 1" });
  await expect(text).toBeVisible();
  await page.locator(".viewer-scroll").focus();
  await text.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
  await page.keyboard.press("Control+c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Local orbit page 1");
  await page.getByRole("button", { name: "Enter fullscreen" }).click();
  await expect(page.getByRole("button", { name: "Exit fullscreen" })).toBeVisible();
  await page.getByRole("button", { name: "Exit fullscreen" }).click();
  await expect(page.getByRole("button", { name: "Enter fullscreen" })).toBeVisible();
  const ended = new Promise<void>((done) => worker.once("close", () => done()));
  await page.getByRole("button", { name: "Close document" }).click();
  await ended;
  await expect(page.locator(".pdfViewer canvas")).toHaveCount(0);
});
