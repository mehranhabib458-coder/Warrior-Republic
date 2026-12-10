import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve("www");
const html = await readFile(path.join(root, "index.html"), "utf8");
const websiteHtml = await readFile(path.resolve("../warrior_republic/index.html"), "utf8");
const shell = await readFile(path.resolve("src/app-shell.js"), "utf8");
const runtime = await readFile(path.resolve("src/firebase-runtime.js"), "utf8");
const css = await readFile(path.join(root, "app-shell.css"), "utf8");

assert.match(html, /assets\/vendor\/jspdf\.umd\.min\.js/);
assert.match(websiteHtml, /cdnjs\.cloudflare\.com\/ajax\/libs\/pdf\.js\/3\.11\.174\/pdf\.min\.js/);
assert.match(html, /assets\/vendor\/pdf\.min\.js/);
assert.match(html, /sourcePdf/);
assert.match(html, /fetch\(OFFICIAL_CONSTITUTION_PDF_URL\)/);
assert.doesNotMatch(html, /window\.open\(OFFICIAL_CONSTITUTION_PDF_URL/);
assert.match(shell, /data-wr-tab="notifications"/);
assert.match(shell, /function showNotificationPage/);
assert.match(runtime, /notificationActionPerformed/);
assert.match(runtime, /tokenReceived/);
assert.match(runtime, /restorePushSubscriptions/);
assert.match(runtime, /getDeliveredNotifications/);
assert.match(shell, /syncDeliveredNotifications/);
assert.match(shell, /if \(showTray && Capacitor\.isNativePlatform\(\)\)/);
assert.doesNotMatch(shell, /status: "delivered"/);
assert.doesNotMatch(shell, /data-wr-tab="chats"|Member directory unavailable|showChats/);
assert.doesNotMatch(shell, /dataSaver|Data saver/);
assert.match(css, /html\[data-theme="light"\]/);

for (const file of [
  "assets/vendor/jspdf.umd.min.js",
  "assets/vendor/pdf.min.js",
  "assets/vendor/pdf.worker.min.js",
  "Warrior_Republic_Constitution and Structure.pdf"
]) {
  await access(path.join(root, file));
}

console.log("App bundle checks passed: notifications, light-theme contrast, and bundled PDF assets.");
