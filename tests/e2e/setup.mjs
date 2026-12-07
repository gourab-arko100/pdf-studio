import { access } from "node:fs/promises";
import { createStaticServer } from "../../scripts/serve-export.mjs";

export default async function setup() {
  await access("out/index.html").catch(() => { throw new Error("Run npm run build before the browser tests."); });
  const server = createStaticServer();
  await new Promise((ready, fail) => {
    server.once("error", fail);
    server.listen(Number(process.env.PDF_STUDIO_TEST_PORT ?? 4173), "127.0.0.1", ready);
  });
  return () => new Promise((done) => {
    server.close(done);
    server.closeAllConnections();
  });
}
