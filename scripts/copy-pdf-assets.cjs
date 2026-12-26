// Serve the matching PDF.js worker/fonts locally, not from an external CDN.
const fs = require("node:fs");
const path = require("node:path");
const dest = path.join(__dirname, "..", "public", "pdfjs");
const source = path.dirname(require.resolve("pdfjs-dist/package.json"));
fs.mkdirSync(dest, { recursive: true });
fs.copyFileSync(path.join(source, "build", "pdf.worker.min.mjs"), path.join(dest, "pdf.worker.min.mjs"));
for (const dir of ["cmaps", "standard_fonts", "wasm"]) {
  fs.cpSync(path.join(source, dir), path.join(dest, dir), { recursive: true });
}
