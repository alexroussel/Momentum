#!/usr/bin/env node
/**
 * Writes the demo history (about three months, see apps/desktop/src/features/journal/demoData.ts)
 * as a Momentum JSON export, for loading into a real build of the app:
 *
 *   node scripts/screenshots/demo-data.mjs out.json
 *
 * Loads the TypeScript module through Vite, so the app's path aliases resolve as in the app.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const APP = path.join(ROOT, "apps/desktop");
const out = process.argv[2];
if (!out) {
  console.error("usage: demo-data.mjs <out.json>");
  process.exit(2);
}

const require = createRequire(path.join(APP, "package.json"));
const { createServer } = await import(pathToFileURL(require.resolve("vite")).href);
const server = await createServer({
  root: APP,
  configFile: path.join(APP, "vite.config.ts"),
  logLevel: "error",
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
try {
  const { generateDemoSessions } = await server.ssrLoadModule("/src/features/journal/demoData.ts");
  const sessions = generateDemoSessions(Date.now());
  fs.writeFileSync(out, JSON.stringify(sessions));
  console.log(`${sessions.length} sessions → ${out}`);
} finally {
  await server.close();
}
