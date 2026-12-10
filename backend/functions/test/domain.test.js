"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeAnnouncement,
  announcementTopic,
  isGlobalAnnouncement,
  isTrackingComplete,
  assertStatusAdvance,
  shouldDeliverToDevice
} = require("../src/domain");

const base = {
  topicId: "bill-001",
  eventId: "bill-001-passed",
  category: "major_law",
  department: "worldCongress",
  status: "passed",
  title: "A bill has passed",
  message: "The recorded legislative status has changed.",
  audience: "department"
};

test("major laws are global even when the requested audience is department-only", () => {
  const announcement = normalizeAnnouncement(base);
  assert.equal(announcement.isGlobal, true);
  assert.equal(isGlobalAnnouncement(announcement), true);
});

test("global major-law notifications reach devices without department subscriptions", () => {
  const announcement = normalizeAnnouncement(base);
  assert.equal(shouldDeliverToDevice(announcement, {
    active: true, notificationsEnabled: true, preferences: {}
  }), true);
});

test("department notices only reach users subscribed to that department", () => {
  const announcement = normalizeAnnouncement({
    ...base,
    topicId: "judiciary-briefing",
    eventId: "judiciary-briefing-published",
    category: "department_update",
    department: "judiciary",
    status: "published",
    audience: "department"
  });
  assert.equal(shouldDeliverToDevice(announcement, {
    active: true, notificationsEnabled: true, preferences: { judiciary: true }
  }), true);
  assert.equal(shouldDeliverToDevice(announcement, {
    active: true, notificationsEnabled: true, preferences: { judiciary: false }
  }), false);
});

test("disabled devices do not receive pushes", () => {
  const announcement = normalizeAnnouncement(base);
  assert.equal(shouldDeliverToDevice(announcement, {
    active: false, notificationsEnabled: true, preferences: {}
  }), false);
  assert.equal(shouldDeliverToDevice(announcement, {
    active: true, notificationsEnabled: false, preferences: {}
  }), false);
});

test("major-law lifecycle ends only after enhancement or a terminal withdrawal/rejection", () => {
  assert.equal(isTrackingComplete("major_law", "passed"), false);
  assert.equal(isTrackingComplete("major_law", "enhanced"), true);
  assert.equal(isTrackingComplete("major_law", "withdrawn"), true);
});

test("a law cannot be enhanced before the passed state", () => {
  assert.throws(() => assertStatusAdvance("major_law", "proposed", "enhanced"), /must be recorded as passed/);
  assert.doesNotThrow(() => assertStatusAdvance("major_law", "passed", "enhanced"));
});

test("a law cannot move backwards", () => {
  assert.throws(() => assertStatusAdvance("major_law", "passed", "under_review"), /cannot move backwards/);
});

test("final court decisions require an earlier ruling or appeal", () => {
  assert.throws(() => assertStatusAdvance("court_case", "case_filed", "final_ruling"), /requires a prior ruling/);
  assert.doesNotThrow(() => assertStatusAdvance("court_case", "ruling_issued", "final_ruling"));
});

test("announcement input is validated before delivery", () => {
  assert.throws(() => normalizeAnnouncement({ ...base, title: " " }), /Title is required/);
  assert.throws(() => normalizeAnnouncement({ ...base, department: "unknown" }), /Unknown department/);
  assert.throws(() => normalizeAnnouncement({ ...base, eventId: "NOT VALID" }), /lowercase identifier/);
});

test("a new major-law tracking topic must not begin at the enhanced stage", () => {
  assert.throws(() => assertStatusAdvance("major_law", null, "enhanced"), /must be recorded as passed/);
  assert.throws(() => assertStatusAdvance("court_case", null, "final_ruling"), /requires a prior ruling/);
});

test("global and department announcements use the topics subscribed to by the Android app", () => {
  assert.equal(announcementTopic(normalizeAnnouncement(base)), "wr-official-global");
  assert.equal(announcementTopic(normalizeAnnouncement({
    ...base,
    topicId: "judiciary-briefing",
    eventId: "judiciary-briefing-published",
    category: "department_update",
    department: "judiciary",
    status: "published",
    audience: "department"
  })), "wr-dept-judiciary");
});
