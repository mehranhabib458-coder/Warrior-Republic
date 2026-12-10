import { Capacitor } from "@capacitor/core";
import { FirebaseMessaging } from "@capacitor-firebase/messaging";

const config = window.WR_FIREBASE_CONFIG || {};
const configured = Boolean(
  config.apiKey &&
  config.projectId &&
  config.appId &&
  !String(config.apiKey).startsWith("CONFIGURE_") &&
  !String(config.projectId).startsWith("configure-")
);
const GLOBAL_ANNOUNCEMENTS_TOPIC = "wr-official-global";
const DEPARTMENT_TOPIC_PREFIX = "wr-dept-";
const PUSH_DEPARTMENTS = ["worldCongress", "judiciary", "executive", "treaties", "constitutional", "government"];
const PUSH_ENABLED_KEY = "wr-app-push-enabled";
let pushListenersReady = false;

async function applyTopicSubscriptions(preferences = {}) {
  await Promise.all([
    FirebaseMessaging.subscribeToTopic({ topic: GLOBAL_ANNOUNCEMENTS_TOPIC }),
    ...PUSH_DEPARTMENTS.map(key => preferences[key]
      ? FirebaseMessaging.subscribeToTopic({ topic: `${DEPARTMENT_TOPIC_PREFIX}${key}` })
      : FirebaseMessaging.unsubscribeFromTopic({ topic: `${DEPARTMENT_TOPIC_PREFIX}${key}` }))
  ]);
}

async function ensureOfficialChannel() {
  await FirebaseMessaging.createChannel({
    id: "official_updates",
    name: "Official updates",
    description: "Official Warrior Republic announcements.",
    importance: 4
  });
}

async function ensureFcmToken() {
  const result = await FirebaseMessaging.getToken();
  if (!result || !result.token) {
    throw new Error("Firebase did not return a device notification token.");
  }
  return result.token;
}

async function enablePush(preferences = {}) {
  if (!configured) throw new Error("Firebase messaging is not configured in this app build.");
  if (!Capacitor.isNativePlatform()) throw new Error("Install the Android app to enable push notifications.");
  const supported = await FirebaseMessaging.isSupported();
  if (!supported.isSupported) throw new Error("Firebase messaging is not supported on this Android device.");
  let permission = await FirebaseMessaging.checkPermissions();
  if (permission.receive !== "granted") permission = await FirebaseMessaging.requestPermissions();
  if (permission.receive !== "granted") throw new Error("Android notification permission was not granted.");
  await ensureOfficialChannel();
  await ensureFcmToken();
  await applyTopicSubscriptions(preferences);
  localStorage.setItem(PUSH_ENABLED_KEY, "true");
  return { success: true, topics: [GLOBAL_ANNOUNCEMENTS_TOPIC] };
}

async function restorePushSubscriptions(preferences = {}) {
  if (!configured || !Capacitor.isNativePlatform() || localStorage.getItem(PUSH_ENABLED_KEY) !== "true") return;
  const permission = await FirebaseMessaging.checkPermissions();
  if (permission.receive === "granted") {
    await ensureOfficialChannel();
    await ensureFcmToken();
    await applyTopicSubscriptions(preferences);
  }
}

function configurePushListeners(onNotification, onNotificationTap, onTokenRefresh) {
  if (!Capacitor.isNativePlatform() || pushListenersReady || !configured) return;
  pushListenersReady = true;
  FirebaseMessaging.addListener("tokenReceived", () => {
    if (localStorage.getItem(PUSH_ENABLED_KEY) !== "true" || typeof onTokenRefresh !== "function") return;
    Promise.resolve(onTokenRefresh()).catch(error => {
      console.warn("Could not restore notification topics after FCM token refresh:", error);
    });
  }).catch(error => console.warn("Could not attach FCM token listener:", error));
  FirebaseMessaging.addListener("notificationReceived", event => {
    onNotification(event && event.notification ? event.notification : {});
  }).catch(error => console.warn("Could not attach notification listener:", error));
  FirebaseMessaging.addListener("notificationActionPerformed", event => {
    onNotificationTap(event && event.notification ? event.notification : {});
  }).catch(error => console.warn("Could not attach notification tap listener:", error));
}

export const FirebaseRuntime = {
  get configured() { return configured; },
  enablePush,
  async restorePushSubscriptions(preferences) { return restorePushSubscriptions(preferences); },
  async updateNotificationPreferences(preferences) {
    if (Capacitor.isNativePlatform() && localStorage.getItem(PUSH_ENABLED_KEY) === "true") {
      await applyTopicSubscriptions(preferences);
    }
    return { success: true };
  },
  configurePushListeners
};
