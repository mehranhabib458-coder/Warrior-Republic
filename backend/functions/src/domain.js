"use strict";

const DEPARTMENTS = Object.freeze([
  "worldCongress",
  "judiciary",
  "executive",
  "treaties",
  "constitutional",
  "government"
]);

const GLOBAL_CATEGORIES = Object.freeze([
  "major_law",
  "constitutional_change",
  "major_court_ruling",
  "national_emergency",
  "treaty",
  "executive_order"
]);

const LAW_STATUSES = Object.freeze([
  "proposed",
  "under_review",
  "passed",
  "enhanced",
  "withdrawn",
  "rejected"
]);

const COURT_STATUSES = Object.freeze([
  "case_filed",
  "hearing_scheduled",
  "ruling_issued",
  "appealed",
  "final_ruling",
  "dismissed",
  "withdrawn"
]);

const GENERAL_STATUSES = Object.freeze([
  "published",
  "updated",
  "completed",
  "withdrawn"
]);

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,79}$/;

function cleanText(value, label, maxLength, required = true) {
  if (typeof value !== "string") {
    if (!required && (value === undefined || value === null)) return "";
    throw new TypeError(`${label} must be text.`);
  }
  const cleaned = value.trim();
  if (required && !cleaned) throw new TypeError(`${label} is required.`);
  if (cleaned.length > maxLength) throw new RangeError(`${label} exceeds ${maxLength} characters.`);
  return cleaned;
}

function validateId(value, label = "Identifier") {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    throw new TypeError(`${label} must be a 2–80 character lowercase identifier using letters, numbers, underscores or hyphens.`);
  }
  return value;
}

function validateDepartment(value) {
  if (!DEPARTMENTS.includes(value)) {
    throw new TypeError("Unknown department.");
  }
  return value;
}

function validateStatus(category, status) {
  const allowed = category === "major_law"
    ? LAW_STATUSES
    : category === "court_case" || category === "major_court_ruling"
      ? COURT_STATUSES
      : GENERAL_STATUSES;
  if (!allowed.includes(status)) {
    throw new TypeError(`Status '${status}' is not valid for category '${category}'.`);
  }
  return status;
}

function isGlobalAnnouncement(announcement) {
  return announcement.audience === "global" || GLOBAL_CATEGORIES.includes(announcement.category);
}

function isTrackingComplete(category, status) {
  if (category === "major_law") {
    return ["enhanced", "withdrawn", "rejected"].includes(status);
  }
  if (category === "court_case" || category === "major_court_ruling") {
    return ["final_ruling", "dismissed", "withdrawn"].includes(status);
  }
  return ["completed", "withdrawn"].includes(status);
}

function assertStatusAdvance(category, previousStatus, nextStatus) {
  validateStatus(category, nextStatus);

  if (category === "major_law") {
    if (nextStatus === "enhanced" && previousStatus !== "passed" && previousStatus !== "enhanced") {
      throw new RangeError("A law must be recorded as passed before it can be marked enhanced.");
    }
    if (previousStatus) {
      const rank = new Map(LAW_STATUSES.map((status, index) => [status, index]));
      if (rank.get(nextStatus) < rank.get(previousStatus)) {
        throw new RangeError("A law's tracked status cannot move backwards.");
      }
    }
  }

  if (category === "court_case" || category === "major_court_ruling") {
    if (nextStatus === "final_ruling" && !["ruling_issued", "appealed", "final_ruling"].includes(previousStatus)) {
      throw new RangeError("A final ruling requires a prior ruling or appeal record.");
    }
    if (previousStatus) {
      const rank = new Map(COURT_STATUSES.map((status, index) => [status, index]));
      if (rank.get(nextStatus) < rank.get(previousStatus)) {
        throw new RangeError("A court matter's tracked status cannot move backwards.");
      }
    }
  }

  return true;
}

function normalizeAnnouncement(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Announcement data is required.");
  }
  const category = cleanText(input.category, "Category", 48);
  const allowedCategories = [
    "major_law",
    "constitutional_change",
    "major_court_ruling",
    "court_case",
    "national_emergency",
    "treaty",
    "executive_order",
    "department_update",
    "general"
  ];
  if (!allowedCategories.includes(category)) throw new TypeError("Unknown announcement category.");

  const audience = input.audience === "global" ? "global" : "department";
  const result = {
    topicId: validateId(input.topicId, "Topic ID"),
    eventId: validateId(input.eventId, "Event ID"),
    category,
    department: validateDepartment(input.department),
    status: validateStatus(category, input.status),
    title: cleanText(input.title, "Title", 160),
    message: cleanText(input.message, "Message", 1200, false),
    audience
  };
  result.isGlobal = isGlobalAnnouncement(result);
  result.trackingComplete = isTrackingComplete(category, result.status);
  return result;
}

function announcementTopic(announcement) {
  if (!announcement || typeof announcement !== "object") {
    throw new TypeError("Announcement is required to select a notification topic.");
  }
  if (announcement.isGlobal === true || isGlobalAnnouncement(announcement)) return "wr-official-global";
  return `wr-dept-${validateDepartment(announcement.department)}`;
}

function shouldDeliverToDevice(announcement, device) {
  if (!device || device.active !== true || device.notificationsEnabled === false) return false;
  if (announcement.isGlobal || isGlobalAnnouncement(announcement)) return true;
  const subscriptions = device.preferences && typeof device.preferences === "object"
    ? device.preferences
    : {};
  return subscriptions[announcement.department] === true;
}

module.exports = {
  DEPARTMENTS,
  GLOBAL_CATEGORIES,
  LAW_STATUSES,
  COURT_STATUSES,
  GENERAL_STATUSES,
  cleanText,
  validateId,
  validateDepartment,
  validateStatus,
  isGlobalAnnouncement,
  isTrackingComplete,
  assertStatusAdvance,
  normalizeAnnouncement,
  announcementTopic,
  shouldDeliverToDevice
};
