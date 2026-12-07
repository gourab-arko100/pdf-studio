import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const site=new URL("../public/ocr-engine/",import.meta.url);
await mkdir(site,{recursive:true});
const packages=new URL("../node_modules/",import.meta.url);
// The core loaders fetch sibling WASM files. Keep the names Tesseract uses for SIMD selection.
for(const [source,name] of [
  ["tesseract.js/dist/worker.min.js.LICENSE.txt","worker.min.js.LICENSE.txt"],
  ["tesseract.js/LICENSE.md","TESSERACT-JS-LICENSE"],
  ["tesseract.js-core/LICENSE","CORE-LICENSE"],
  ["tesseract.js-core/tesseract-core-lstm.js","tesseract-core-lstm.wasm.js"],
  ["tesseract.js-core/tesseract-core-lstm.wasm","tesseract-core-lstm.wasm"],
  ["tesseract.js-core/tesseract-core-simd-lstm.js","tesseract-core-simd-lstm.wasm.js"],
  ["tesseract.js-core/tesseract-core-simd-lstm.wasm","tesseract-core-simd-lstm.wasm"],
]) await cp(new URL(source,packages),new URL(name,site));


// On a fatal initialization error, forward the response and close the dedicated worker.
const source=await readFile(new URL("tesseract.js/dist/worker.min.js",packages),"utf8");
const guard=[
  "const sendOcrMessage=self.postMessage.bind(self);",
  "self.postMessage=(message,...args)=>{",
  "sendOcrMessage(message,...args);",
  "if(message?.status==='reject'&&['load','loadLanguage','initialize'].includes(message.action))self.close();",
  "};",
].join("\n");
await writeFile(new URL("worker.min.js",site),guard+"\n"+source);
