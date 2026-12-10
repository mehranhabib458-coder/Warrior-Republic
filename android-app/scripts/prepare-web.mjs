import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(appRoot, "..");
const webDir = path.join(appRoot, "www");
const sourceDir = path.join(repoRoot, "warrior_republic");
const sourceHtml = path.join(sourceDir, "index.html");
const sourcePdf = path.join(sourceDir, "Warrior_Republic_Constitution and Structure.pdf");
const sourceShellJs = path.join(appRoot, "src", "app-shell.js");
const sourceShellCss = path.join(appRoot, "src", "app-shell.css");
const sourceEmblemBase64 = path.join(appRoot, "assets", "wr-emblem.webp.b64");

await rm(webDir, { recursive: true, force: true });
await mkdir(path.join(webDir, "assets", "vendor"), { recursive: true });

let html = await readFile(sourceHtml, "utf8");
html = html
  .replace('<script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>', '<script src="./assets/vendor/jspdf.umd.min.js"></script>')
  .replace('<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script>', '<script src="./assets/vendor/pdf.min.js"></script>');
html = html.replace("</head>", '<script>window.WR_APP_RUNTIME = true;</script>\n</head>');

if (!html.includes('id="wr-app-shell-style"')) {
  html = html.replace(
    "</head>",
    [
      '<meta name="mobile-web-app-capable" content="yes">',
      '<meta name="apple-mobile-web-app-capable" content="yes">',
      '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
      '<meta name="theme-color" content="#081422">',
      '<link id="wr-app-shell-style" rel="stylesheet" href="./app-shell.css">',
      "</head>"
    ].join("\n")
  );
}

if (!html.includes('src="./app-shell.js"')) {
  html = html.replace("</body>", '<script src="./app-shell.js"></script>\n</body>');
}

const firebaseConfigPath = path.join(appRoot, "firebase", "firebase-config.json");
const firebaseExamplePath = path.join(appRoot, "firebase", "firebase-config.example.json");
let firebaseConfig;
try {
  firebaseConfig = JSON.parse(await readFile(firebaseConfigPath, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  firebaseConfig = JSON.parse(await readFile(firebaseExamplePath, "utf8"));
}
const firebaseConfigScript = `<script id="wr-firebase-config">window.WR_FIREBASE_CONFIG=${JSON.stringify(firebaseConfig).replace(/</g, "\\u003c")};</script>`;
if (!html.includes('id="wr-firebase-config"')) {
  html = html.replace("</head>", `${firebaseConfigScript}\n</head>`);
}

await writeFile(path.join(webDir, "index.html"), html, "utf8");
await copyFile(sourceShellCss, path.join(webDir, "app-shell.css"));
await copyFile(sourcePdf, path.join(webDir, "Warrior_Republic_Constitution and Structure.pdf"));
await copyFile(path.join(appRoot, "node_modules", "jspdf", "dist", "jspdf.umd.min.js"), path.join(webDir, "assets", "vendor", "jspdf.umd.min.js"));
await copyFile(path.join(appRoot, "node_modules", "pdfjs-dist", "build", "pdf.min.js"), path.join(webDir, "assets", "vendor", "pdf.min.js"));
await copyFile(path.join(appRoot, "node_modules", "pdfjs-dist", "build", "pdf.worker.min.js"), path.join(webDir, "assets", "vendor", "pdf.worker.min.js"));
const emblemBase64 = (await readFile(sourceEmblemBase64, "utf8")).trim();
await writeFile(path.join(webDir, "assets", "wr-emblem.webp"), Buffer.from(emblemBase64, "base64"));

await build({
  entryPoints: [sourceShellJs],
  bundle: true,
  platform: "browser",
  format: "iife",
  target: ["es2020"],
  outfile: path.join(webDir, "app-shell.js"),
  legalComments: "none",
  minify: true
});

console.log("Prepared app bundle from the existing Warrior Republic website.");
console.log("The original website source files were not modified.");
