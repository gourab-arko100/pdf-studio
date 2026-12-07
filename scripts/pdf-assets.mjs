import "./pdf-display.mjs";
import { cp, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../node_modules/pdfjs-dist/", import.meta.url);
const output = new URL("../public/pdf-engine/", import.meta.url);
await mkdir(output, { recursive: true });
for (const [source, name] of [
  ["build/pdf.worker.min.mjs", "pdf.worker.min.mjs"], ["cmaps", "cmaps"],
  ["standard_fonts", "standard_fonts"], ["wasm", "wasm"], ["iccs", "iccs"], ["web/images", "images"], ["LICENSE", "LICENSE"]
]) {
  await cp(fileURLToPath(new URL(source, root)), fileURLToPath(new URL(name, output)), { recursive: true });
}
