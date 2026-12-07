import { mkdir, readFile, writeFile } from "node:fs/promises";

const source = new URL("../node_modules/pdfjs-dist/build/pdf.mjs", import.meta.url);
const folder = new URL("../lib/pdf/runtime/", import.meta.url);
let display = await readFile(source, "utf8");

// PDF.js 5.4 shares a static page mapper across every loaded document. A viewer reset
// zeros it, and inspecting a donor document overwrites the active viewer's page count.
// Studio manages page order in its own model, so each PDF transport needs its own mapper.
const mapperStart = display.indexOf("class PagesMapper {");
const mapperEnd = display.indexOf("\n}\n", mapperStart);
if (mapperStart < 0 || mapperEnd < 0) throw new Error("Check the PDF.js page mapper after updating pdfjs-dist.");
const mapper = display.slice(mapperStart, mapperEnd)
  .replace(/static #(idToPageNumber|pageNumberToId|prevIdToPageNumber|pagesNumber|listeners)/g, "#$1")
  .replaceAll("PagesMapper.#", "this.#");
display = display.slice(0, mapperStart) + mapper + display.slice(mapperEnd);

function patch(from, to) {
  if (display.split(from).length !== 2) throw new Error("The PDF.js transport layout changed. Review the local display shim.");
  display = display.replace(from, to);
}

patch("#pagesMapper = PagesMapper.instance;\n  constructor(pageIndex, pageInfo, transport, pdfBug = false) {",
  "#pagesMapper;\n  constructor(pageIndex, pageInfo, transport, pdfBug = false) {\n    this.#pagesMapper = transport.studioPagesMapper;");
patch("#pagesMapper = PagesMapper.instance;\n  constructor(messageHandler, loadingTask, networkStream, params, factory) {",
  "#pagesMapper = new PagesMapper();\n  get studioPagesMapper() { return this.#pagesMapper; }\n  constructor(messageHandler, loadingTask, networkStream, params, factory) {");
display = display.replace(/\n\/\/# sourceMappingURL=pdf\.mjs\.map\s*$/, "\n");
await mkdir(folder, {recursive:true});
await writeFile(new URL("display.mjs", folder), display);

