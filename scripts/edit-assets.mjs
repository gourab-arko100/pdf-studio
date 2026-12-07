import { build } from "esbuild";

await build({
  entryPoints: ["lib/editing/export-worker.ts"],
  outfile: "public/pdf-engine/edit-worker.mjs",
  bundle: true,
  format: "esm",
  platform: "browser",
  minify: true,
  target: "es2022",
  legalComments: "eof",
});

