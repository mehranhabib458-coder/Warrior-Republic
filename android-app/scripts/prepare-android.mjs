import { copyFile, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const androidRoot = path.join(appRoot, "android");
const resRoot = path.join(androidRoot, "app", "src", "main", "res");
const emblem = path.join(appRoot, "www", "assets", "wr-emblem.webp");

try {
  await readdir(resRoot);
} catch {
  throw new Error("Android resources were not found. Run 'npx cap add android' first.");
}

try {
  await readdir(emblem);
  throw new Error("Expected the emblem path to be a file.");
} catch (error) {
  if (error.code !== "ENOTDIR" && error.code !== "EISDIR") {
    // Continue with a direct file copy to produce a clearer missing-file error.
  }
}

const legacyFolders = ["mipmap-mdpi", "mipmap-hdpi", "mipmap-xhdpi", "mipmap-xxhdpi", "mipmap-xxxhdpi"];
for (const folder of legacyFolders) {
  const targetFolder = path.join(resRoot, folder);
  await mkdir(targetFolder, { recursive: true });
  for (const filename of ["ic_launcher.png", "ic_launcher_round.png", "ic_launcher.webp", "ic_launcher_round.webp"]) {
    await rm(path.join(targetFolder, filename), { force: true });
  }
  await copyFile(emblem, path.join(targetFolder, "ic_launcher.webp"));
  await copyFile(emblem, path.join(targetFolder, "ic_launcher_round.webp"));
}

const foregroundFolder = path.join(resRoot, "drawable-nodpi");
await mkdir(foregroundFolder, { recursive: true });
await copyFile(emblem, path.join(foregroundFolder, "ic_launcher_foreground.webp"));

const colorsFolder = path.join(resRoot, "values");
await mkdir(colorsFolder, { recursive: true });
await writeFile(
  path.join(colorsFolder, "wr_launcher_colors.xml"),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="wr_launcher_background">#081422</color>
</resources>
`,
  "utf8"
);

const adaptiveFolder = path.join(resRoot, "mipmap-anydpi-v26");
await mkdir(adaptiveFolder, { recursive: true });
const adaptiveIcon = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/wr_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
`;
await writeFile(path.join(adaptiveFolder, "ic_launcher.xml"), adaptiveIcon, "utf8");
await writeFile(path.join(adaptiveFolder, "ic_launcher_round.xml"), adaptiveIcon, "utf8");

console.log("Installed Warrior Republic launcher icons from the existing app emblem.");
