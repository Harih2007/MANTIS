import { createServer } from "node:http";
import {
  createReadStream,
  readFileSync,
  writeFileSync,
  copyFileSync,
  mkdirSync,
  statSync,
} from "node:fs";
import { extname } from "node:path";
import { createHash } from "node:crypto";
const root = new URL("./", import.meta.url),
  dest = new URL("dist/", root);
const ort = "node_modules/onnxruntime-web/dist/",
  font = "node_modules/@fontsource-variable/manrope/";
const assets = {
  "manrope.woff2": font + "files/manrope-latin-wght-normal.woff2",
  "font-license.txt": font + "LICENSE",
  "ort-license.txt": "ort-license.txt",
};
for (const file of [
  "index.html",
  "manifest.webmanifest",
  "mantis.svg",
  "app.js",
  "styles.css",
  "finder.js",
  "object-search.js",
  "memory.js",
  "vision-worker.js",
  "yolov8n-coco.onnx",
])
  assets[file] = file;
const gpu = [];
for (const variant of ["wasm", "webgpu"]) {
  const suffix = variant === "webgpu" ? ".asyncify" : "";
  for (const f of [
    "ort." + variant + ".min.mjs",
    "ort-wasm-simd-threaded" + suffix + ".mjs",
    "ort-wasm-simd-threaded" + suffix + ".wasm",
  ]) {
    assets[f] = ort + f;
    if (suffix) gpu.push(f);
  }
}
mkdirSync(dest, { recursive: true });
// The Android installer is a separate web download, never an offline asset.
const installer = "Mantis-1.1.apk";
copyFileSync(new URL(installer, root), new URL(installer, dest));
const hash = createHash("sha256");
for (const [name, src] of Object.entries(assets)) {
  const source = new URL(src, root);
  if (!statSync(source).size) throw Error("Missing " + src);
  hash.update(name).update(readFileSync(source));
  copyFileSync(source, new URL(name, dest));
}
const offline = Object.keys(assets).filter((n) => !gpu.includes(n));
const sw = readFileSync(new URL("offline.js", root), "utf8");
writeFileSync(
  new URL("sw.js", dest),
  "const VERSION='mantis-" +
    hash.update(sw).digest("hex").slice(0, 16) +
    "', ASSETS=" +
    JSON.stringify(offline) +
    ";\n" +
    sw,
);
console.log("Web app ready in dist/");
if (!process.argv.includes("--build")) {
  const mime = {
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".css": "text/css",
    ".html": "text/html; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".wasm": "application/wasm",
    ".webmanifest": "application/manifest+json",
    ".txt": "text/plain",
    ".apk": "application/vnd.android.package-archive",
  };
  const files = new Set([...Object.keys(assets), "sw.js", installer]);
  const port = Number(process.env.PORT || 4173);
  createServer((req, res) => {
    const name = req.url.split("?")[0].slice(1) || "index.html";
    if (!files.has(name) || !["GET", "HEAD"].includes(req.method))
      return res.writeHead(404).end();
    const file = new URL(name, dest);
    res.writeHead(200, {
      "Content-Type": mime[extname(name)] || "application/octet-stream",
      "Content-Length": statSync(file).size,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache",
      "Permissions-Policy": "camera=(self), microphone=(self)",
    });
    if (req.method === "HEAD") return res.end();
    createReadStream(file)
      .on("error", () => res.destroy())
      .pipe(res);
  }).listen(port, "127.0.0.1", () =>
    console.log("Mantis at http://127.0.0.1:" + port),
  );
}
