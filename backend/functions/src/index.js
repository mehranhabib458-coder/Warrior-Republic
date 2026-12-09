"use strict";

const crypto = require("node:crypto");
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
  shouldDeliverToDevice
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

async function notifyUser(uid, title, body, data) {
  const snapshot = await db.collection("pushDevices")
    .where("uid", "==", uid)
    .where("active", "==", true)
    .get();

  const devices = snapshot.docs
    .map(doc => ({ ref: doc.ref, ...doc.data() }))
    .filter(device => device.notificationsEnabled !== false);

  if (!devices.length) return { matched: 0, sent: 0, failed: 0 };
  return sendToDevices(devices, { title, body }, data);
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

    const deviceSnapshot = await db.collection("pushDevices").where("active", "==", true).get();
    const eligibleDevices = deviceSnapshot.docs
      .map(doc => ({ ref: doc.ref, ...doc.data() }))
      .filter(device => shouldDeliverToDevice(announcement, device));

    const delivery = await sendToDevices(
      eligibleDevices,
      { title: announcement.title, body: announcement.message || `Official status update: ${announcement.status.replaceAll("_", " ")}.` },
      {
        eventId: announcement.eventId,
        topicId: announcement.topicId,
        category: announcement.category,
        department: announcement.department,
        status: announcement.status,
        isGlobal: announcement.isGlobal,
        trackingComplete: announcement.trackingComplete
      }
    );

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


exports.listVerifiedMembers = onCall({ region: REGION }, async request => {
  try {
    const uid = requireAuth(request);
    await requireVerifiedMember(uid);
    const snapshot = await db.collection("users")
      .where("isVerifiedMember", "==", true)
      .where("disabled", "==", false)
      .limit(100)
      .get();

    const members = snapshot.docs
      .filter(doc => doc.id !== uid)
      .map(doc => {
        const data = doc.data();
        return {
          uid: doc.id,
          displayName: String(data.displayName || "Warrior Republic member").slice(0, 100),
          institutionalRole: String(data.institutionalRole || "member").slice(0, 80)
        };
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName));

    return { members };
  } catch (error) {
    throw asHttpsError(error);
  }
});

exports.startDirectConversation = onCall({ region: REGION }, async request => {
  try {
    const uid = requireAuth(request);
    await requireVerifiedMember(uid);
    const recipientUid = validateUid(request.data && request.data.recipientUid, "Recipient UID");
    if (recipientUid === uid) throw new HttpsError("invalid-argument", "You cannot start a conversation with yourself.");
    await requireVerifiedMember(recipientUid);

    const pair = [uid, recipientUid].sort();
    const conversationId = crypto.createHash("sha256").update(pair.join(":")).digest("hex").slice(0, 40);
    const conversationRef = db.collection("conversations").doc(conversationId);
    await db.runTransaction(async transaction => {
      const existing = await transaction.get(conversationRef);
      if (!existing.exists) {
        transaction.create(conversationRef, {
          memberIds: pair,
          createdBy: uid,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
          lastMessageAt: null,
          lastMessagePreview: ""
        });
      }
    });
    return { success: true, conversationId, memberIds: pair };
  } catch (error) {
    throw asHttpsError(error);
  }
});

exports.sendDirectMessage = onCall({ region: REGION }, async request => {
  try {
    const uid = requireAuth(request);
    await requireVerifiedMember(uid);
    const conversationId = validateId(request.data && request.data.conversationId, "Conversation ID");
    const body = String(request.data && request.data.body || "").trim();
    if (!body || body.length > 4000) {
      throw new HttpsError("invalid-argument", "Messages must contain between 1 and 4,000 characters.");
    }

    const conversationRef = db.collection("conversations").doc(conversationId);
    const messageRef = conversationRef.collection("messages").doc();
    const conversation = await conversationRef.get();
    if (!conversation.exists || !conversation.data().memberIds.includes(uid)) {
      throw new HttpsError("permission-denied", "You are not a member of this conversation.");
    }

    const recipients = conversation.data().memberIds.filter(memberId => memberId !== uid);
    await db.runTransaction(async transaction => {
      const fresh = await transaction.get(conversationRef);
      if (!fresh.exists || !fresh.data().memberIds.includes(uid)) {
        throw new HttpsError("permission-denied", "You are not a member of this conversation.");
      }
      transaction.create(messageRef, {
        senderUid: uid,
        body,
        type: "text",
        createdAt: FieldValue.serverTimestamp()
      });
      transaction.update(conversationRef, {
        lastMessagePreview: body.slice(0, 140),
        lastMessageAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        lastMessageSenderUid: uid
      });
    });

    const deliveryResults = await Promise.all(recipients.map(recipientUid =>
      notifyUser(
        recipientUid,
        "New Warrior Republic message",
        "You have received a new private message.",
        { conversationId, messageId: messageRef.id, kind: "chat" }
      )
    ));

    return { success: true, messageId: messageRef.id, push: deliveryResults };
  } catch (error) {
    throw asHttpsError(error);
  }
});

exports.markConversationRead = onCall({ region: REGION }, async request => {
  try {
    const uid = requireAuth(request);
    await requireVerifiedMember(uid);
    const conversationId = validateId(request.data && request.data.conversationId, "Conversation ID");
    const conversationRef = db.collection("conversations").doc(conversationId);
    const conversation = await conversationRef.get();
    if (!conversation.exists || !conversation.data().memberIds.includes(uid)) {
      throw new HttpsError("permission-denied", "You are not a member of this conversation.");
    }

    await conversationRef.collection("readReceipts").doc(uid).set({
      uid,
      lastReadAt: FieldValue.serverTimestamp()
    });
    return { success: true, conversationId };
  } catch (error) {
    throw asHttpsError(error);
  }
});

exports.listMyConversations = onCall({ region: REGION }, async request => {
  try {
    const uid = requireAuth(request);
    await requireVerifiedMember(uid);
    const snapshots = await db.collection("conversations")
      .where("memberIds", "array-contains", uid)
      .orderBy("updatedAt", "desc")
      .limit(50)
      .get();

    return {
      conversations: snapshots.docs.map(doc => ({
        conversationId: doc.id,
        ...doc.data(),
        createdAt: doc.data().createdAt && doc.data().createdAt.toDate().toISOString(),
        updatedAt: doc.data().updatedAt && doc.data().updatedAt.toDate().toISOString(),
        lastMessageAt: doc.data().lastMessageAt && doc.data().lastMessageAt.toDate().toISOString()
      }))
    };
  } catch (error) {
    throw asHttpsError(error);
  }
});
