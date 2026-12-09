import { initializeApp, getApps } from "firebase/app";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from "firebase/auth";
import {
  getFunctions,
  httpsCallable
} from "firebase/functions";
import {
  getFirestore,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot
} from "firebase/firestore";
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

let app = null;
let auth = null;
let functions = null;
let firestore = null;
let pushListenersReady = false;
let notificationCallback = () => {};
let notificationTapCallback = () => {};

if (configured) {
  try {
    app = getApps().length ? getApps()[0] : initializeApp(config);
    auth = getAuth(app);
    functions = getFunctions(app, "asia-south1");
    firestore = getFirestore(app);
  } catch (error) {
    console.error("Warrior Republic Firebase initialization failed:", error);
    app = auth = functions = firestore = null;
  }
}

function ensureConfigured() {
  if (!configured || !auth || !functions || !firestore) {
    throw new Error("The Warrior Republic Firebase project has not been configured for this app build.");
  }
}

async function call(name, payload = {}) {
  ensureConfigured();
  const result = await httpsCallable(functions, name)(payload);
  return result.data;
}

const GLOBAL_ANNOUNCEMENTS_TOPIC = "wr-official-global";
const DEPARTMENT_TOPIC_PREFIX = "wr-dept-";
const PUSH_DEPARTMENTS = ["worldCongress", "judiciary", "executive", "treaties", "constitutional", "government"];
const PUSH_ENABLED_KEY = "wr-app-push-enabled";

async function applyTopicSubscriptions(preferences = {}) {
  const tasks = [
    FirebaseMessaging.subscribeToTopic({ topic: GLOBAL_ANNOUNCEMENTS_TOPIC }),
    ...PUSH_DEPARTMENTS.map(key => preferences[key]
      ? FirebaseMessaging.subscribeToTopic({ topic: `${DEPARTMENT_TOPIC_PREFIX}${key}` })
      : FirebaseMessaging.unsubscribeFromTopic({ topic: `${DEPARTMENT_TOPIC_PREFIX}${key}` }))
  ];
  await Promise.all(tasks);
}

async function registerCurrentDevice(preferences = {}) {
  ensureConfigured();
  if (!Capacitor.isNativePlatform()) {
    throw new Error("Push notifications are available in the Android application, not this browser preview.");
  }

  const support = await FirebaseMessaging.isSupported();
  if (!support.isSupported) throw new Error("Firebase Messaging is not supported on this Android device.");

  let permissions = await FirebaseMessaging.checkPermissions();
  if (permissions.receive !== "granted") {
    permissions = await FirebaseMessaging.requestPermissions();
  }
  if (permissions.receive !== "granted") {
    throw new Error("Notification permission was not granted on this device.");
  }

  await FirebaseMessaging.createChannel({
    id: "official_updates",
    name: "Official updates",
    description: "Official Warrior Republic announcements.",
    importance: 4
  });

  const tokenResult = await FirebaseMessaging.getToken();
  if (!tokenResult.token) throw new Error("Firebase did not return a device notification token.");

  await applyTopicSubscriptions(preferences);
  localStorage.setItem(PUSH_ENABLED_KEY, "true");
  return { success: true, topics: [GLOBAL_ANNOUNCEMENTS_TOPIC] };
}

async function restorePushSubscriptions(preferences = {}) {
  ensureConfigured();
  if (!Capacitor.isNativePlatform() || localStorage.getItem(PUSH_ENABLED_KEY) !== "true") return;
  const permissions = await FirebaseMessaging.checkPermissions();
  if (permissions.receive !== "granted") return;
  await applyTopicSubscriptions(preferences);
}

async function syncPushTopics(preferences = {}) {
  if (!Capacitor.isNativePlatform() || localStorage.getItem(PUSH_ENABLED_KEY) !== "true") return;
  await applyTopicSubscriptions(preferences);
}

function configurePushListeners(onNotification, onNotificationTap) {
  notificationCallback = typeof onNotification === "function" ? onNotification : () => {};
  notificationTapCallback = typeof onNotificationTap === "function" ? onNotificationTap : () => {};
  if (!Capacitor.isNativePlatform() || pushListenersReady || !configured) return;
  pushListenersReady = true;

  FirebaseMessaging.addListener("notificationReceived", event => {
    notificationCallback(event && event.notification ? event.notification : {});
  }).catch(error => console.warn("Could not attach notification listener:", error));

  FirebaseMessaging.addListener("notificationActionPerformed", event => {
    notificationTapCallback(
      event && event.notification ? event.notification : {}
    );
  }).catch(error => console.warn("Could not attach notification tap listener:", error));
}

export const FirebaseRuntime = {
  get configured() { return Boolean(configured && auth && functions && firestore); },
  get currentUser() { return auth ? auth.currentUser : null; },

  watchAuth(callback) {
    if (!this.configured) {
      callback(null);
      return () => {};
    }
    return onAuthStateChanged(auth, callback);
  },

  async signIn(email, password) {
    ensureConfigured();
    const credential = await signInWithEmailAndPassword(auth, email, password);
    return credential.user;
  },

  async signOut() {
    if (!this.configured) return;
    await signOut(auth);
  },

  call,

  async listVerifiedMembers() {
    return call("listVerifiedMembers");
  },

  async startConversation(recipientUid) {
    return call("startDirectConversation", { recipientUid });
  },

  async sendMessage(conversationId, body) {
    return call("sendDirectMessage", { conversationId, body });
  },

  async markConversationRead(conversationId) {
    return call("markConversationRead", { conversationId });
  },

  async getNotificationFeed() {
    return call("getOfficialNotificationFeed");
  },

  async markNotificationRead(eventId) {
    return call("markOfficialNotificationRead", { eventId });
  },

  async updateNotificationPreferences(preferences) {
    await syncPushTopics(preferences);
    return { success: true };
  },

  async enablePush(preferences) {
    return registerCurrentDevice(preferences);
  },

  async restorePushSubscriptions(preferences) {
    return restorePushSubscriptions(preferences);
  },

  configurePushListeners,

  subscribeConversations(uid, callback, onError) {
    ensureConfigured();
    const q = query(
      collection(firestore, "conversations"),
      where("memberIds", "array-contains", uid),
      orderBy("updatedAt", "desc"),
      limit(50)
    );
    return onSnapshot(q, snapshot => {
      callback(snapshot.docs.map(doc => ({ conversationId: doc.id, ...doc.data() })));
    }, onError);
  },

  subscribeMessages(conversationId, callback, onError) {
    ensureConfigured();
    const q = query(
      collection(firestore, "conversations", conversationId, "messages"),
      orderBy("createdAt", "asc"),
      limit(100)
    );
    return onSnapshot(q, snapshot => {
      callback(snapshot.docs.map(doc => ({ messageId: doc.id, ...doc.data() })));
    }, onError);
  }
};
