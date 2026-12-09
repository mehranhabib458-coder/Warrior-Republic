import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const firebaseDir = path.join(repoRoot, "android-app", "firebase");
const raw = process.env.WR_GOOGLE_SERVICES_JSON;

if (!raw) {
  console.log("WR_GOOGLE_SERVICES_JSON is not set; the build will use example Firebase placeholders.");
  process.exit(0);
}

let googleServices;
try {
  googleServices = JSON.parse(raw);
} catch {
  throw new Error("WR_GOOGLE_SERVICES_JSON must contain valid JSON.");
}

const projectId = googleServices.project_info?.project_id;
const projectNumber = googleServices.project_info?.project_number;
const clients = Array.isArray(googleServices.client) ? googleServices.client : [];
const androidClient = clients.find(client =>
  client.client_info?.android_client_info?.package_name === "org.warriorrepublic.mobile"
);
const appId = androidClient?.client_info?.mobilesdk_app_id;
const apiKey = androidClient?.api_key?.find(item => item.current_key)?.current_key;

if (!projectId || !projectNumber || !androidClient || !appId || !apiKey) {
  throw new Error("The Firebase config must include project data and the registered org.warriorrepublic.mobile Android app.");
}

await mkdir(firebaseDir, { recursive: true });
await writeFile(
  path.join(firebaseDir, "google-services.json"),
  JSON.stringify(googleServices, null, 2),
  "utf8"
);
await writeFile(
  path.join(firebaseDir, "firebase-config.json"),
  JSON.stringify({
    apiKey,
    projectId,
    appId,
    messagingSenderId: String(projectNumber)
  }),
  "utf8"
);

console.log("Validated and prepared Firebase configuration for the Android build.");
