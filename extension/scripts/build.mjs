// Builds the extension once per browser family: same code, different manifest.
//   dist/chromium  Chrome, Edge, Brave, Opera, Vivaldi (MV3 service worker)
//   dist/firefox   Firefox (MV3 event page via background.scripts)
import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));

const common = {
  manifest_version: 3,
  name: "__MSG_extName__",
  description: "__MSG_extDescription__",
  version: pkg.version,
  default_locale: "en",
  permissions: ["tabs", "storage", "alarms"],
  icons: { 32: "icons/32.png", 64: "icons/64.png", 128: "icons/128.png" },
  action: {
    default_popup: "popup.html",
    default_icon: { 32: "icons/32.png", 64: "icons/64.png" },
  },
};

const targets = {
  chromium: {
    ...common,
    minimum_chrome_version: "116",
    background: { service_worker: "background.js" },
  },
  firefox: {
    ...common,
    background: { scripts: ["background.js"] },
    browser_specific_settings: {
      gecko: { id: "extension@momentum.app", strict_min_version: "128.0" },
    },
  },
};

for (const [name, manifest] of Object.entries(targets)) {
  const out = join(root, "dist", name);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await build({
    entryPoints: ["background", "blocked", "popup"].map((e) => join(root, "src", `${e}.ts`)),
    outdir: out,
    bundle: true,
    format: "iife",
    target: name === "firefox" ? "firefox128" : "chrome116",
    minify: false,
    logLevel: "warning",
  });
  for (const file of ["blocked.html", "popup.html", "pages.css"]) {
    await cp(join(root, "src", file), join(out, file));
  }
  await cp(join(root, "public"), out, { recursive: true });
  await writeFile(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`built dist/${name}`);
}
