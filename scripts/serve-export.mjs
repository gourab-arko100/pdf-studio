import { createServer } from "node:http";
import { readFileSync, createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve("out");
const deployment = JSON.parse(readFileSync("vercel.json", "utf8"));
const headers = Object.fromEntries(deployment.headers[0].headers.map(({ key, value }) => [key, value]));
const mime = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm",
};

export function createStaticServer() {
  return createServer(async (request, response) => {
    try {
      const pathname = new URL(request.url, "http://localhost").pathname;
      const path = resolve(root, "." + decodeURIComponent(pathname === "/" ? "/index.html" : pathname));
      if (!path.startsWith(root + sep) || !(await stat(path)).isFile()) throw new Error("Missing file");
      response.writeHead(200, { ...headers, "Content-Type": mime[extname(path)] ?? "application/octet-stream" });
      createReadStream(path).pipe(response);
    } catch {
      response.writeHead(404).end("File not found");
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createStaticServer().listen(4173, "127.0.0.1", () => console.log("PDF Studio export at http://127.0.0.1:4173"));
}
