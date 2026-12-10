"use strict";

const { initializeApp, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { FieldValue } = require("firebase-admin/firestore");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const {
  DEPARTMENTS,
  validateId,
  normalizeAnnouncement,
  assertStatusAdvance,
  announcementTopic
} = require("./domain");

if (getApps().length === 0) initializeApp();

const db = getFirestore();
const REGION = "asia-south1";
const MAX_PUSH_BATCH = 500;

function requireAuth(request) {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError("unauthenticated", "Sign in with an authorized Warrior Republic account.");
  }
  return request.auth.uid;
}

function validateUid(value, label = "User UID") {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{2,128}$/.test(value)) {
    throw new HttpsError("invalid-argument", `${label} is invalid.`);
  }
  return value;
}

function requirePublisher(request) {
  const uid = requireAuth(request);
  const claims = request.auth.token || {};
  const role = claims.wrRole || claims.role;
  if (claims.admin !== true && !["administrator", "official_publisher"].includes(role)) {
    throw new HttpsError("permission-denied", "Only an authorized official publisher may perform this action.");
  }
  return uid;
}

async function requireVerifiedMember(uid) {
  const snapshot = await db.collection("users").doc(uid).get();
  if (!snapshot.exists || snapshot.data().isVerifiedMember !== true || snapshot.data().disabled === true) {
    throw new HttpsError("permission-denied", "This account is not an active verified Warrior Republic member.");
  }
  return snapshot.data();
}

function asHttpsError(error, fallback = "internal") {
  if (error instanceof HttpsError) return error;
  if (error instanceof TypeError || error instanceof RangeError) {
    return new HttpsError("invalid-argument", error.message);
  }
  console.error("Warrior Republic backend error:", error);
  return new HttpsError(fallback, "The request could not be completed.");
}

function normalizePreferences(input, current = {}) {
  if (input === undefined || input === null) return { ...current };
  if (typeof input !== "object" || Array.isArray(input)) {
    throw new HttpsError("invalid-argument", "Notification preferences must be an object.");
  }
  const result = { ...current };
  for (const [key, value] of Object.entries(input)) {
    if (!DEPARTMENTS.includes(key) || typeof value !== "boolean") {
      throw new HttpsError("invalid-argument", "Each notification preference must use a known department and a true/false value.");
    }
    result[key] = value;
  }
  return result;
}

async function sendToDevices(devices, notification, data) {
  const valid = devices.filter(device => typeof device.fcmToken === "string" && device.fcmToken.length > 20);
  let sent = 0;
  let failed = 0;
  const staleRefs = [];

  for (let offset = 0; offset < valid.length; offset += MAX_PUSH_BATCH) {
    const chunk = valid.slice(offset, offset + MAX_PUSH_BATCH);
    const response = await getMessaging().sendEachForMulticast({
      tokens: chunk.map(device => device.fcmToken),
      notification,
      data: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, String(value ?? "")])),
      android: {
        priority: "high",
        notification: {
          channelId: "official_updates",
          sound: "default"
        }
      }
    });
    sent += response.successCount;
    failed += response.failureCount;
    response.responses.forEach((item, index) => {
      if (!item.success && [
        "messaging/registration-token-not-registered",
        "messaging/invalid-registration-token"
      ].includes(item.error && item.error.code)) {
        staleRefs.push(chunk[index].ref);
      }
    });
  }

  for (const ref of staleRefs) {
    try { await ref.update({ active: false, disabledAt: FieldValue.serverTimestamp() }); }
    catch (error) { console.warn("Could not deactivate a stale push token:", error.message); }
  }

  return { matched: valid.length, sent, failed, staleTokensRemoved: staleRefs.length };
}

exports.provisionMember = onCall({ region: REGION }, async request => {
  try {
    requirePublisher(request);
    const uid = validateUid(request.data && request.data.uid, "Member UID");
    const displayName = String(request.data.displayName || "").trim().slice(0, 100);
    const institutionalRole = String(request.data.institutionalRole || "member").trim().slice(0, 80);

    await getAuth().getUser(uid);
    await db.collection("users").doc(uid).set({
      uid,
      displayName,
      displayNameLower: displayName.toLowerCase(),
      institutionalRole,
      isVerifiedMember: true,
      disabled: false,
      provisionedAt: FieldValue.serverTimestamp(),
      provisionedBy: request.auth.uid
    }, { merge: true });

    return { success: true, uid };
  } catch (error) {
    throw asHttpsError(error);
  }
});

exports.registerPushDevice = onCall({ region: REGION }, async request => {
  try {
    const uid = requireAuth(request);
    await requireVerifiedMember(uid);
    const deviceId = validateId(request.data && request.data.deviceId, "Device ID");
    const fcmToken = request.data && request.data.fcmToken;
    const platform = request.data && request.data.platform;
    if (typeof fcmToken !== "string" || fcmToken.length < 20 || fcmToken.length > 4096) {
      throw new HttpsError("invalid-argument", "A valid Firebase Cloud Messaging token is required.");
    }
    if (platform !== "android") {
      throw new HttpsError("invalid-argument", "Only the Android application is currently supported.");
    }

    const deviceRef = db.collection("pushDevices").doc(`${uid}_${deviceId}`);
    const current = await deviceRef.get();
    const previous = current.exists ? current.data() : {};
    const member = await db.collection("users").doc(uid).get();
    const memberPreferences = member.exists ? member.data().notificationPreferences || {} : {};
    const preferences = normalizePreferences(
      request.data.preferences,
      previous.preferences || memberPreferences
    );
    const notificationsEnabled = request.data.notificationsEnabled !== false;

    await db.collection("users").doc(uid).set({
      notificationPreferences: preferences
    }, { merge: true });

    await deviceRef.set({
      uid,
      deviceId,
      platform,
      fcmToken,
      active: true,
      notificationsEnabled,
      preferences,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return { success: true, deviceId, notificationsEnabled, preferences };
  } catch (error) {
    throw asHttpsError(error);
  }
});

exports.unregisterPushDevice = onCall({ region: REGION }, async request => {
  try {
    const uid = requireAuth(request);
    await requireVerifiedMember(uid);
    const deviceId = validateId(request.data && request.data.deviceId, "Device ID");
    await db.collection("pushDevices").doc(`${uid}_${deviceId}`).delete();
    return { success: true };
  } catch (error) {
    throw asHttpsError(error);
  }
});

exports.updateNotificationPreferences = onCall({ region: REGION }, async request => {
  try {
    const uid = requireAuth(request);
    await requireVerifiedMember(uid);
    const userRef = db.collection("users").doc(uid);
    const user = await userRef.get();
    const current = user.exists ? user.data().notificationPreferences || {} : {};
    const preferences = normalizePreferences(request.data && request.data.preferences, current);

    await userRef.set({ notificationPreferences: preferences }, { merge: true });
    const devices = await db.collection("pushDevices").where("uid", "==", uid).get();
    const batch = db.batch();
    devices.docs.forEach(doc => batch.update(doc.ref, { preferences, updatedAt: FieldValue.serverTimestamp() }));
    if (!devices.empty) await batch.commit();

    return { success: true, preferences };
  } catch (error) {
    throw asHttpsError(error);
  }
});

exports.publishOfficialUpdate = onCall({ region: REGION, timeoutSeconds: 120 }, async request => {
  try {
    const publisherUid = requirePublisher(request);
    const announcement = normalizeAnnouncement(request.data);
    const eventRef = db.collection("officialAnnouncementEvents").doc(announcement.eventId);
    const topicRef = db.collection("officialAnnouncementTopics").doc(announcement.topicId);

    const result = await db.runTransaction(async transaction => {
      const [eventSnapshot, topicSnapshot] = await Promise.all([
        transaction.get(eventRef),
        transaction.get(topicRef)
      ]);

      if (eventSnapshot.exists) return { duplicate: true, trackingComplete: Boolean(eventSnapshot.data().trackingComplete) };
      const previous = topicSnapshot.exists ? topicSnapshot.data() : null;
      if (previous && previous.trackingComplete === true) {
        throw new HttpsError("failed-precondition", "Tracking for this official matter is complete. Start a new topic for a later legal or administrative event.");
      }
      if (previous && previous.category !== announcement.category) {
        throw new HttpsError("failed-precondition", "An official tracking topic cannot change category.");
      }
      if (previous && previous.department !== announcement.department) {
        throw new HttpsError("failed-precondition", "An official tracking topic cannot change department.");
      }
      if (previous) {
        try { assertStatusAdvance(announcement.category, previous.status, announcement.status); }
        catch (error) { throw asHttpsError(error, "failed-precondition"); }
      }

      const event = {
        ...announcement,
        publisherUid,
        createdAt: FieldValue.serverTimestamp()
      };
      transaction.create(eventRef, event);
      transaction.set(topicRef, {
        topicId: announcement.topicId,
        category: announcement.category,
        department: announcement.department,
        status: announcement.status,
        title: announcement.title,
        latestEventId: announcement.eventId,
        trackingComplete: announcement.trackingComplete,
        isGlobal: announcement.isGlobal,
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: publisherUid
      }, { merge: true });

      return { duplicate: false, trackingComplete: announcement.trackingComplete };
    });

    if (result.duplicate) return { success: true, duplicate: true, delivery: null };

    const topic = announcementTopic(announcement);
    const messageId = await getMessaging().send({
      topic,
      notification: {
        title: announcement.title,
        body: announcement.message || `Official status update: ${announcement.status.replaceAll("_", " ")}.`
      },
      data: Object.fromEntries(Object.entries({
        eventId: announcement.eventId,
        topicId: announcement.topicId,
        category: announcement.category,
        department: announcement.department,
        status: announcement.status,
        isGlobal: announcement.isGlobal,
        trackingComplete: announcement.trackingComplete
      }).map(([key, value]) => [key, String(value ?? "")])),
      android: {
        priority: "high",
        notification: {
          channelId: "official_updates",
          sound: "default"
        }
      }
    });
    const delivery = { topic, messageId };

    return {
      success: true,
      duplicate: false,
      isGlobal: announcement.isGlobal,
      trackingComplete: announcement.trackingComplete,
      delivery
    };
  } catch (error) {
    throw asHttpsError(error);
  }
});

exports.getOfficialNotificationFeed = onCall({ region: REGION }, async request => {
  try {
    const uid = requireAuth(request);
    const member = await requireVerifiedMember(uid);
    const preferences = member.notificationPreferences || {};
    const events = await db.collection("officialAnnouncementEvents")
      .orderBy("createdAt", "desc")
      .limit(100)
      .get();

    const visibleEvents = events.docs.filter(doc => {
      const data = doc.data();
      return data.isGlobal === true || preferences[data.department] === true;
    }).slice(0, 50);

    const readDocs = visibleEvents.length ? await Promise.all(
      visibleEvents.map(doc => db.collection("users").doc(uid).collection("notificationReads").doc(doc.id).get())
    ) : [];

    return {
      notifications: visibleEvents.map((doc, index) => {
        const data = doc.data();
        return {
          eventId: doc.id,
          topicId: data.topicId,
          category: data.category,
          department: data.department,
          status: data.status,
          title: data.title,
          message: data.message,
          isGlobal: data.isGlobal === true,
          trackingComplete: data.trackingComplete === true,
          createdAt: data.createdAt && typeof data.createdAt.toDate === "function"
            ? data.createdAt.toDate().toISOString()
            : null,
          read: readDocs[index] ? readDocs[index].exists : false
        };
      })
    };
  } catch (error) {
    throw asHttpsError(error);
  }
});

exports.markOfficialNotificationRead = onCall({ region: REGION }, async request => {
  try {
    const uid = requireAuth(request);
    await requireVerifiedMember(uid);
    const eventId = validateId(request.data && request.data.eventId, "Event ID");
    const event = await db.collection("officialAnnouncementEvents").doc(eventId).get();
    if (!event.exists) throw new HttpsError("not-found", "The official notification was not found.");

    await db.collection("users").doc(uid).collection("notificationReads").doc(eventId).set({
      eventId,
      readAt: FieldValue.serverTimestamp()
    });
    return { success: true, eventId };
  } catch (error) {
    throw asHttpsError(error);
  }
});


