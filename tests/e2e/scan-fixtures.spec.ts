import { readFile, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { degrees, PDFDocument } from "pdf-lib";

test("records OCR output from faded, rotated, skewed, column, and table scans", async ({ page }, info) => {
  test.setTimeout(75000);
  await page.goto("/");
  const scans = await page.evaluate(() => {
    const kinds = ["faded", "rotated", "skewed", "columns", "table"];
    return kinds.map((kind) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1300;
      canvas.height = 840;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, 1300, 840);
      context.fillStyle = kind === "faded" ? "#a0a0a0" : "#101010";
      context.font = "bold 42px Arial";
      if (kind === "skewed") { context.translate(65, 25); context.rotate(.035); }
      if (kind === "columns") {
        for (let i = 0; i < 5; i++) {
          context.fillText("WEST DISTRICT " + (i + 1), 110, 130 + i * 84);
          context.fillText("EAST DISTRICT " + (i + 1), 720, 130 + i * 84);
        }
      } else if (kind === "table") {
        for (let i = 0; i < 4; i++) {
          context.strokeRect(100, 100 + i * 95, 950, 95);
          context.fillText(["ITEM", "PAPER", "INK", "FOLDERS"][i], 140, 163 + i * 95);
          context.fillText(["COUNT", "125", "48", "90"][i], 720, 163 + i * 95);
        }
      } else {
        context.fillText(kind.toUpperCase() + " SCAN FIXTURE", 130, 235);
        context.fillText("REFERENCE NUMBER 74125", 130, 385);
      }
      return canvas.toDataURL().split(",")[1];
    });
  });
  const pdf = await PDFDocument.create();
  for (const [i, scan] of scans.entries()) {
    const source = pdf.addPage([650, 420]);
    if (i === 1) source.setRotation(degrees(90));
    source.drawImage(await pdf.embedPng(Buffer.from(scan, "base64")), { x: 0, y: 0, width: 650, height: 420 });
  }
  await page.getByLabel("Choose a PDF file").setInputFiles({ name: "scan-fixtures.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await expect(page.getByRole("button", { name: "Organize pages", exact: true })).toBeEnabled();
  await page.getByLabel("Intelligent tools").selectOption("ocr");
  const dialog = page.getByRole("dialog", { name: "Recognize text" });
  await dialog.getByLabel("Recognition pages").selectOption({ label: "All pages" });
  await dialog.getByRole("button", { name: "Start OCR", exact: true }).click();
  await expect(dialog.getByText("Recognition finished for 5 page(s).")).toBeVisible({ timeout: 60000 });
  const pending = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download JSON" }).click();
  const downloaded = await pending;
  const transcription = JSON.parse(await readFile((await downloaded.path())!, "utf8")) as { pages: { page: number; text: string }[] };
  await writeFile(info.outputPath("scan-transcription.json"), JSON.stringify(transcription.pages.map(({page,text})=>({page,text})), null, 2));
  expect(transcription.pages).toHaveLength(5);
  expect(transcription.pages[0].text).toContain("FADED SCAN FIXTURE");
  expect(transcription.pages[2].text).toContain("SKEWED SCAN FIXTURE");
  expect(transcription.pages[3].text).toContain("WEST DISTRICT");
  expect(transcription.pages[3].text).toContain("EAST DISTRICT");
  expect(transcription.pages[4].text).toContain("PAPER");
});
