import { expect, test, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { PDFDocument, StandardFonts, degrees, setCharacterSpacing } from "pdf-lib";

const require = createRequire(import.meta.url);
async function fixture(count = 2, inherited = false) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Courier);
  for (let i = 0; i < count; i++) {
    const page = pdf.addPage(i % 2 ? [600, 400] : [400, 600]);
    if (i % 3 === 2) page.setRotation(degrees(90));
    if (inherited) page.pushOperators(setCharacterSpacing(3));
    page.drawText("SAMPLE" + (i + 1), { x: 70, y: 360, font, size: 22 });
    page.drawText("MARKER" + (i + 1), { x: 70, y: 270, font, size: 22 });
  }
  return Buffer.from(await pdf.save());
}

async function open(page: Page, bytes: Buffer) {
  await page.getByLabel("Choose a PDF file").setInputFiles({ name: "release.pdf", mimeType: "application/pdf", buffer: bytes });
  await expect(page.getByRole("button", { name: "Organize pages", exact: true })).toBeEnabled({ timeout: 15000 });
}

test.beforeEach(async ({ page }) => { await page.goto("/"); });

test("checks responsive tool access at eight widths and accessibility landmarks", async ({ page, browserName }) => {
  test.setTimeout(75000);
  const widths = [360, 390, 430, 768, 1024, 1280, 1440, 1920];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole("heading", { name: "PDF tools" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
  if (browserName === "chromium") {
    await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
    const checks = await page.evaluate(async () => {
      const axe = (globalThis as typeof globalThis & { axe: typeof import("axe-core") }).axe;
      return (await axe.run({ runOnly: { type: "tag", values: ["wcag2a","wcag2aa","wcag21aa"] } })).violations
        .map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target }) => target) }));
    });
    expect(checks).toEqual([]);
  }
  await open(page, await fixture());
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of ["Next page", "Organize pages", "Download edited PDF"]) {
      const box = await page.getByRole("button", { name, exact: true }).boundingBox();
      expect(box, name).not.toBeNull();
      expect(box!.x, name).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, name).toBeLessThanOrEqual(width + 1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
});

test("shortcuts respect modal focus and page selection works from the keyboard", async ({ page }) => {
  await open(page, await fixture());
  const shortcuts = page.getByRole("button", { name: "Keyboard shortcuts" });
  await shortcuts.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Control+f");
  expect(await page.getByRole("textbox", { name: "Search text" }).count()).toBe(0);
  await page.keyboard.press("Escape");
  await expect(shortcuts).toBeFocused();
  await page.keyboard.press("Control+f");
  await expect(page.getByRole("textbox", { name: "Search text" })).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Organize pages", exact: true }).click();
  const organizer = page.getByRole("dialog", { name: "Organize PDF" });
  await organizer.getByRole("button", { name: "Select page 2", exact: true }).press("Space");
  await organizer.getByRole("button", { name: "Move to start", exact: true }).press("Enter");
  await organizer.getByRole("button", { name: "Back to editor", exact: true }).press("Enter");
  await expect(page.locator('.pdfViewer [data-page-number="1"] .textLayer')).toContainText("SAMPLE2");
});

test("native worker refuses inherited state and resolves multiple original operands before rewriting", async ({ page }) => {
  const invalid = await fixture(1, true);
  const clean = await fixture(1);
  const result = await page.evaluate(async ({ malformed, supported }) => {
    type Reply = { kind: string; message?: string; buffer?: ArrayBuffer };
    function ask(message: object) {
      return new Promise<Reply>((resolve, reject) => {
        const worker = new Worker("/pdf-engine/edit-worker.mjs", { type: "module" });
        worker.onerror = (error) => { worker.terminate(); reject(error.message); };
        worker.onmessage = ({ data }: MessageEvent<Reply>) => {
          if (data.kind !== "progress") { worker.terminate(); resolve(data); }
        };
        worker.postMessage(message);
      });
    }
    const rejected = await ask({ operation: "native", file: new Blob([Uint8Array.from(malformed)]), index: 0, before: "SAMPLE1" });
    const edits = { first: { index: 0, rotation: 0, objects: [
      { kind: "native", before: "SAMPLE1", after: "MARKER1" },
      { kind: "native", before: "MARKER1", after: "NEW" },
    ] } };
    const edited = await ask({ operation: "export", file: new Blob([Uint8Array.from(supported)]), edits });
    return { message: rejected.message, data: edited.buffer ? [...new Uint8Array(edited.buffer)] : [], error: edited.message };
  }, { malformed: [...invalid], supported: [...clean] });
  expect(result.message).toContain("inherited text state");
  expect(result.error).toBeUndefined();
  const output = await PDFDocument.load(Uint8Array.from(result.data));
  expect(output.getPageCount()).toBe(1);
  await open(page, Buffer.from(result.data));
  const text = page.locator(".pdfViewer .textLayer").first();
  await expect(text).toContainText("MARKER1");
  await expect(text).toContainText("NEW");
  await expect(text).not.toContainText("SAMPLE1");
});

test("cancelled export terminates its worker and permits retry without a network upload", async ({ page }) => {
  const requests: { url: string; method: string }[] = [];
  page.on("request", (request) => {
    if (request.url().startsWith("http")) requests.push({ url: request.url(), method: request.method() });
  });
  await page.addInitScript(() => {
    const Original = window.Worker;
    let held = false;
    class TestWorker extends Original {
      private held = false;
      postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        if (!held && message && typeof message === "object" && "operation" in message && message.operation === "export") {
          held = this.held = true;
          return;
        }
        if (Array.isArray(options)) super.postMessage(message, options);
        else super.postMessage(message, options);
      }
      terminate() {
        if (this.held) document.documentElement.dataset.cancelledWorker = "yes";
        super.terminate();
      }
    }
    window.Worker = TestWorker;
  });
  const response = await page.reload();
  expect(response?.headers()["content-security-policy"]).toContain("connect-src 'self'");
  await open(page, await fixture());
  await page.getByRole("button", { name: "Fit to page", exact: true }).click();
  await page.getByRole("button", { name: "Add text", exact: true }).click();
  const box = (await page.locator('[data-edit-page="1"]').boundingBox())!;
  await page.mouse.click(box.x + box.width * .25, box.y + box.height * .35);
  await page.getByLabel("Text", { exact: true }).fill("LOCAL EXPORT");
  await page.getByRole("button", { name: "Download edited PDF" }).click();
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  await page.getByRole("button", { name: "Cancel export", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-cancelled-worker", "yes");
  await expect(page.getByText(/Export cancelled/)).toBeVisible();
  await page.getByRole("button", { name: "Download edited PDF" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  await download;
  expect(requests.filter(({ url, method }) => new URL(url).origin !== new URL(page.url()).origin || method !== "GET")).toEqual([]);
});

for (const count of [10, 50, 100, 250, 500]) {
  test("lazy viewing and navigation of " + count + " mixed-size pages", async ({ page }) => {
    await open(page, await fixture(count));
    const number = page.getByRole("textbox", { name: "Page number" });
    await number.fill(String(count));
    await number.press("Enter");
    await expect(page.locator('.pdfViewer [data-page-number="' + count + '"] .textLayer')).toContainText("SAMPLE" + count);
    expect(await page.locator(".pdfViewer .canvasWrapper canvas").count()).toBeLessThan(15);
  });
}

test("Phase 5 sessions migrate and the catalog never lists document bytes", async ({ page }) => {
  const bytes = [...await fixture()];
  await page.evaluate(async (bytes) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("pdf-studio-recovery", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("sessions", { keyPath: "id" });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction("sessions", "readwrite");
        transaction.objectStore("sessions").put({ id: "phase5-fixture", name: "Legacy session", modified: 1, bytes: bytes.length,
          version: 1, snapshot: { file: { asset: "file", name: "legacy.pdf", type: "application/pdf", bytes: Uint8Array.from(bytes).buffer },
            edits: {}, view: { page: 1, zoom: "page-fit", single: false, thumbnails: false } } });
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onerror = () => { db.close(); reject(transaction.error); };
      };
    });
    const original = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...args: Parameters<IDBObjectStore["getAll"]>) {
      if (this.name === "sessions") throw new Error("The session list attempted to load every PDF.");
      return original.apply(this, args);
    };
  }, bytes);
  await page.getByRole("button", { name: "Local sessions", exact: true }).click();
  const manager = page.getByRole("dialog", { name: "Local sessions" });
  await expect(manager.getByText("Legacy session", { exact: true })).toBeVisible();
  await manager.getByRole("button", { name: "Rename" }).click();
  await manager.getByLabel("New session name").fill("Migrated");
  await manager.getByRole("button", { name: "Apply name" }).click();
  await expect(manager.getByText("Migrated", { exact: true })).toBeVisible();
  await manager.getByRole("button", { name: "Resume" }).click();
  await expect(page.locator(".pdfViewer .textLayer").first()).toContainText("SAMPLE1");
});
