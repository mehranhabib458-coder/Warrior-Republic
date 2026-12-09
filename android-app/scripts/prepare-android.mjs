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

const firebaseSource = path.join(appRoot, "firebase", "google-services.json");
const firebaseExample = path.join(appRoot, "firebase", "google-services.example.json");
const firebaseTarget = path.join(androidRoot, "app", "google-services.json");
try {
  await copyFile(firebaseSource, firebaseTarget);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  await copyFile(firebaseExample, firebaseTarget);
  console.warn("Using placeholder Google Services config. Push delivery will remain inactive until a real Firebase Android config is installed.");
}

const manifestPath = path.join(androidRoot, "app", "src", "main", "AndroidManifest.xml");
let manifest = await (await import("node:fs/promises")).readFile(manifestPath, "utf8");
if (!manifest.includes('android.permission.POST_NOTIFICATIONS')) {
  manifest = manifest.replace(
    "<application",
    '    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\\n    <application'
  );
}
if (!manifest.includes('com.google.firebase.messaging.default_notification_channel_id')) {
  manifest = manifest.replace(
    "</application>",
    '        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="official_updates" />\\n        <meta-data android:name="com.google.firebase.messaging.default_notification_icon" android:resource="@drawable/wr_notification_icon" />\\n    </application>'
  );
}
await (await import("node:fs/promises")).writeFile(manifestPath, manifest, "utf8");

const drawableFolder = path.join(resRoot, "drawable");
await mkdir(drawableFolder, { recursive: true });
await writeFile(path.join(drawableFolder, "wr_notification_icon.xml"), `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M12,2 L21,12 L12,22 L3,12 Z" />
    <path
        android:fillColor="#FF081422"
        android:pathData="M12,6 L16.5,12 L12,18 L7.5,12 Z" />
</vector>
`, "utf8");

console.log("Installed Warrior Republic launcher icons from the existing app emblem.");console.log("Installed Warrior Republic launcher icons from the existing app emblem.");
