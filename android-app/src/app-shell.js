import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { FirebaseRuntime } from "./firebase-runtime.js";
import { LocalNotifications } from "@capacitor/local-notifications";

(() => {
  "use strict";

  const DEPARTMENTS = [
    { key: "worldCongress", title: "World Congress", description: "Bills, laws, votes and legislative records." },
    { key: "judiciary", title: "Judiciary", description: "Court proceedings, decisions and rulings." },
    { key: "executive", title: "Executive Office", description: "Executive Orders, policies and official actions." },
    { key: "treaties", title: "Treaty Office", description: "Treaty signing, ratification and publication." },
    { key: "constitutional", title: "Constitutional Affairs", description: "Constitutional amendments and formal changes." },
    { key: "government", title: "Government Departments", description: "Appointments and departmental announcements." }
  ];

  const ROUTE_TAB = {
    overview: "home",
    dashboard: "home",
    congress: "home",
    courts: "home",
    constitution: "home",
    laws: "home",
    blueprints: "home",
    treaties: "home",
    orders: "more",
    policies: "more"
  };

  let activeTab = "home";
  let currentState = { type: "route", key: "overview", tab: "home" };
  const routeStack = [];
  let sheetView = null;
  let returnSheetView = null;
  let notificationHistory = loadHistory();
  let notificationStatusMessage = "";

  const $ = (selector, root = document) => root.querySelector(selector);

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  const APP_SETTING_DEFAULTS = {
    reduceMotion: false,
    compactLayout: false,
    textSize: "normal"
  };

  function loadAppSettings() {
    try {
      const stored = JSON.parse(localStorage.getItem("wr-app-settings") || "{}");
      return {
        ...APP_SETTING_DEFAULTS,
        ...stored,
        textSize: ["small", "normal", "large"].includes(stored.textSize) ? stored.textSize : "normal"
      };
    } catch {
      return { ...APP_SETTING_DEFAULTS };
    }
  }

  function applyAppSettings(settings = loadAppSettings()) {
    document.body.classList.toggle("wr-reduce-motion", Boolean(settings.reduceMotion));
    document.body.classList.toggle("wr-compact-layout", Boolean(settings.compactLayout));
    document.documentElement.dataset.wrAppTextSize = settings.textSize;
  }

  function saveAppSettings(settings) {
    try {
      localStorage.setItem("wr-app-settings", JSON.stringify(settings));
    } catch (error) {
      console.warn("Could not save application settings:", error);
    }
    applyAppSettings(settings);
  }

  function loadPreferences() {
    const defaults = Object.fromEntries(DEPARTMENTS.map(department => [department.key, false]));
    try {
      const stored = JSON.parse(localStorage.getItem("wr-app-notification-preferences") || "{}");
      return { ...defaults, ...stored };
    } catch {
      return defaults;
    }
  }

  function savePreferences(preferences) {
    try {
      localStorage.setItem("wr-app-notification-preferences", JSON.stringify(preferences));
    } catch (error) {
      console.warn("Could not save notification preferences:", error);
    }
    if (Capacitor.isNativePlatform() && FirebaseRuntime.configured) {
      FirebaseRuntime.updateNotificationPreferences(preferences).catch(error => {
        notificationStatusMessage = `Could not update notification subscriptions: ${error.message}`;
        if (sheetView === "preferences") renderSheet();
      });
    }
  }

  function loadHistory() {
    try {
      const stored = JSON.parse(localStorage.getItem("wr-app-notification-history") || "[]");
      return Array.isArray(stored) ? stored : [];
    } catch {
      return [];
    }
  }

  function saveHistory() {
    try {
      localStorage.setItem("wr-app-notification-history", JSON.stringify(notificationHistory.slice(0, 100)));
    } catch (error) {
      console.warn("Could not save notification history:", error);
    }
  }

  function tabForRoute(route) {
    return ROUTE_TAB[route] || "more";
  }

  function setActiveTab(tab) {
    activeTab = tab;
    document.querySelectorAll("[data-wr-tab]").forEach(button => {
      const selected = button.dataset.wrTab === tab;
      button.setAttribute("aria-current", selected ? "page" : "false");
    });
  }

  function routeTo(route) {
    closeSheet();
    routeStack.push({ ...currentState });
    const tab = tabForRoute(route);
    currentState = { type: "route", key: route, tab };
    setActiveTab(tab);
    if (typeof window.navigate === "function") {
      window.navigate(route);
    } else {
      const fallback = document.querySelector('[data-nav="' + CSS.escape(route) + '"]');
      if (fallback) fallback.click();
    }
  }

  function showHub(kind, push = true) {
    closeSheet();
    if (push) routeStack.push({ ...currentState });
    currentState = { type: "hub", hub: kind, tab: "home" };
    setActiveTab("home");
    const main = $("#main");
    if (!main) return;

    const configs = kind === "governance"
      ? {
          kicker: "Institutions of the Republic",
          title: "Governance",
          intro: "Enter the existing institutional sections of the Warrior Republic.",
          cards: [
            ["👑", "President's Desk", "Executive administration and presidential records.", "dashboard"],
            ["§", "World Congress", "Legislative records and congressional activity.", "congress"],
            ["⚖", "Judicial Administration", "Judicial administration and court records.", "courts"]
          ]
        }
      : {
          kicker: "Official records and documents",
          title: "Constitutional Library",
          intro: "Open the existing official document collections and legal repositories.",
          cards: [
            ["§", "The Constitution", "The supreme constitutional collection and Articles.", "constitution"],
            ["⚖", "Warrior Lawbook", "Ordinary laws and legal records.", "laws"],
            ["▤", "Blueprints", "Institutional and governance blueprints.", "blueprints"],
            ["✧", "Treaties", "Treaty records and agreements.", "treaties"]
          ]
        };

    main.innerHTML = `
      <section class="wr-app-hub" aria-labelledby="wr-app-hub-title">
        <p class="wr-app-hub-kicker">${escapeHtml(configs.kicker)}</p>
        <h2 id="wr-app-hub-title">${escapeHtml(configs.title)}</h2>
        <p class="wr-app-hub-intro">${escapeHtml(configs.intro)}</p>
        <div class="wr-app-hub-grid">
          ${configs.cards.map(([symbol, title, description, route]) => `
            <button type="button" class="wr-app-hub-card" data-wr-route="${escapeHtml(route)}">
              <span class="wr-app-hub-symbol" aria-hidden="true">${escapeHtml(symbol)}</span>
              <strong>${escapeHtml(title)}</strong>
              <span>${escapeHtml(description)}</span>
            </button>
          `).join("")}
        </div>
        <div class="wr-app-hub-note">These sections open the existing Warrior Republic records. Their legal text and original website content remain the source of truth.</div>
      </section>
    `;
    main.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }



  function showWelcome() {
    closeSheet();
    routeStack.length = 0;
    currentState = { type: "app-page", key: "welcome", tab: "home" };
    setActiveTab("home");
    const main = $("#main");
    if (!main) return;
    main.innerHTML = `
      <section class="wr-app-welcome" aria-labelledby="wr-app-welcome-title">
        <img src="./assets/wr-emblem.webp" alt="" class="wr-app-welcome-mark">
        <p class="wr-app-page-kicker">Official application</p>
        <h2 id="wr-app-welcome-title">Welcome to the Warrior Republic</h2>
        <p>Explore the Republic's institutions, constitutional records and official publications through a mobile experience designed around the original website.</p>
        <button type="button" class="wr-app-welcome-enter" data-wr-action="enter-app">Enter the Republic <span aria-hidden="true">→</span></button>
        <span class="wr-app-welcome-foot">Official content remains governed by the published records.</span>
      </section>
    `;
    main.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }


  function showAppSettings(push = true) {
    closeSheet();
    if (push) routeStack.push({ ...currentState });
    currentState = { type: "app-page", key: "settings", tab: "more" };
    setActiveTab("more");
    const main = $("#main");
    if (!main) return;
    const settings = loadAppSettings();

    main.innerHTML = `
      <section class="wr-app-page" aria-labelledby="wr-app-settings-title">
        <p class="wr-app-page-kicker">Application controls</p>
        <h2 id="wr-app-settings-title">Reading preferences</h2>
        <p class="wr-app-page-intro">Adjust the mobile experience on this device. These settings do not change official records or the website's source content.</p>
        <div class="wr-app-settings-group">
          <label class="wr-app-setting-row">
            <span><strong>Reduce motion</strong><small>Minimize transitions and animated effects.</small></span>
            <input type="checkbox" data-wr-setting="reduceMotion" ${settings.reduceMotion ? "checked" : ""}>
          </label>
          <label class="wr-app-setting-row">
            <span><strong>Compact layout</strong><small>Use tighter spacing to fit more content on screen.</small></span>
            <input type="checkbox" data-wr-setting="compactLayout" ${settings.compactLayout ? "checked" : ""}>
          </label>
          <label class="wr-app-setting-row wr-app-setting-select">
            <span><strong>Text size</strong><small>Choose a comfortable reading size.</small></span>
            <select data-wr-setting="textSize" aria-label="Application text size">
              <option value="small" ${settings.textSize === "small" ? "selected" : ""}>Small</option>
              <option value="normal" ${settings.textSize === "normal" ? "selected" : ""}>Normal</option>
              <option value="large" ${settings.textSize === "large" ? "selected" : ""}>Large</option>
            </select>
          </label>
        </div>
        <p class="wr-app-page-note">Your choices are stored on this device. They do not affect another user's app or modify the official website.</p>
        <button type="button" class="wr-app-secondary-action" data-wr-action="back-to-more">← Back to More</button>
      </section>
    `;
    main.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function showMorePage(push = true) {
    closeSheet();
    if (push) routeStack.push({ ...currentState });
    currentState = { type: "app-page", key: "more", tab: "more" };
    setActiveTab("more");
    const main = $("#main");
    if (!main) return;

    main.innerHTML = `
      <section class="wr-app-page" aria-labelledby="wr-app-more-title">
        <p class="wr-app-page-kicker">Application menu</p>
        <h2 id="wr-app-more-title">More</h2>
        <p class="wr-app-page-intro">Access the Republic's institutions, official records and application controls.</p>
        <div class="wr-app-page-section-title">Institutions and records</div>
        <div class="wr-app-page-grid">
          <button type="button" class="wr-app-page-card" data-wr-hub="governance">
            <span class="symbol" aria-hidden="true">🏛</span>
            <strong>Governance</strong>
            <span>President's Desk, World Congress and Judicial Administration.</span>
          </button>
          <button type="button" class="wr-app-page-card" data-wr-hub="library">
            <span class="symbol" aria-hidden="true">▤</span>
            <strong>Constitutional Library</strong>
            <span>The Constitution, Warrior Lawbook, blueprints and treaties.</span>
          </button>
          <button type="button" class="wr-app-page-card" data-wr-route="orders">
            <span class="symbol" aria-hidden="true">⌘</span>
            <strong>Executive Orders</strong>
            <span>Official executive orders and records.</span>
          </button>
          <button type="button" class="wr-app-page-card" data-wr-route="policies">
            <span class="symbol" aria-hidden="true">▧</span>
            <strong>Policies</strong>
            <span>Government policies and administrative records.</span>
          </button>
          <button type="button" class="wr-app-page-card" data-wr-route="overview">
            <span class="symbol" aria-hidden="true">⌂</span>
            <strong>Website Homepage</strong>
            <span>Open the original Warrior Republic website homepage.</span>
          </button>
        </div>
        <div class="wr-app-page-section-title">Application controls</div>
        <div class="wr-app-page-grid">
          <button type="button" class="wr-app-page-card" data-wr-action="notifications">
            <span class="symbol" aria-hidden="true">♢</span>
            <strong>Notifications</strong>
            <span>View official announcement history.</span>
          </button>
          <button type="button" class="wr-app-page-card" data-wr-action="preferences">
            <span class="symbol" aria-hidden="true">⚙</span>
            <strong>Notification preferences</strong>
            <span>Choose department updates to follow.</span>
          </button>
          <button type="button" class="wr-app-page-card" data-wr-action="theme">
            <span class="symbol" aria-hidden="true">◐</span>
            <strong>Appearance</strong>
            <span>Switch between the existing light and dark themes.</span>
          </button>
          <button type="button" class="wr-app-page-card" data-wr-action="app-settings">
            <span class="symbol" aria-hidden="true">⚙</span>
            <strong>Reading preferences</strong>
            <span>Manage motion, compact layout and text size.</span>
          </button>
        </div>
        <p class="wr-app-page-note">The website remains the source of truth for official text and documents. The app changes the navigation experience, not the underlying legal records.</p>
      </section>
    `;
    main.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function goHome() {
    closeSheet();
    routeStack.length = 0;
    showHub("governance", false);
  }

  function insertChrome() {
    if ($("#wr-app-topbar")) return;
    document.body.classList.add("wr-app-mode");

    const topbar = document.createElement("header");
    topbar.id = "wr-app-topbar";
    topbar.innerHTML = `
      <div class="wr-app-brand">
        <img class="wr-app-brand-mark" src="./assets/wr-emblem.webp" alt="Warrior Republic official emblem">
        <div class="wr-app-brand-copy">
          <strong>WARRIOR REPUBLIC</strong>
          <span>Official application</span>
        </div>
      </div>
      <button type="button" class="wr-app-icon-button" data-wr-action="notifications" aria-label="Open official notifications">
        <span aria-hidden="true">♢</span><span class="wr-app-unread-dot" hidden></span>
      </button>
    `;

    const bottom = document.createElement("nav");
    bottom.id = "wr-app-bottomnav";
    bottom.setAttribute("aria-label", "Main application navigation");
    bottom.innerHTML = `
      <button type="button" class="wr-app-tab" data-wr-tab="home" aria-current="page"><span class="wr-app-tab-icon" aria-hidden="true">⌂</span><span>Home</span></button>
      <button type="button" class="wr-app-tab" data-wr-tab="notifications" aria-current="false"><span class="wr-app-tab-icon" aria-hidden="true">♢</span><span>Notifications</span></button>
      <button type="button" class="wr-app-tab" data-wr-tab="more" aria-current="false"><span class="wr-app-tab-icon" aria-hidden="true">☰</span><span>More</span></button>
    `;

    const backdrop = document.createElement("div");
    backdrop.id = "wr-app-sheet-backdrop";
    backdrop.innerHTML = '<section id="wr-app-sheet" role="dialog" aria-modal="true" aria-labelledby="wr-app-sheet-title"></section>';

    document.body.append(topbar, bottom, backdrop);
    renderNotificationBadge();
  }

  function setSheet(view) {
    sheetView = view;
    const backdrop = $("#wr-app-sheet-backdrop");
    const sheet = $("#wr-app-sheet");
    if (!backdrop || !sheet) return;
    backdrop.classList.add("open");
    renderSheet();
    const closeButton = $(".wr-app-sheet-close", sheet);
    if (closeButton) closeButton.focus();
  }

  function closeSheet() {
    const backdrop = $("#wr-app-sheet-backdrop");
    if (backdrop) backdrop.classList.remove("open");
    sheetView = null;
    returnSheetView = null;
  }

  function sheetHeader(title) {
    return `
      <div class="wr-app-sheet-handle" aria-hidden="true"></div>
      <div class="wr-app-sheet-head">
        <h2 id="wr-app-sheet-title">${escapeHtml(title)}</h2>
        <button type="button" class="wr-app-sheet-close" data-wr-action="close-sheet" aria-label="Close panel">×</button>
      </div>
    `;
  }

  function renderNotifications() {
    const unread = notificationHistory.filter(item => !item.read).length;
    const list = notificationHistory.map(item => {
      const date = item.createdAt ? new Date(item.createdAt).toLocaleString() : "Received on this device";
      const category = escapeHtml(item.department || "Official announcement") + " · " + escapeHtml(String(item.status || "published").replaceAll("_", " "));
      return '<article class="wr-app-notice-card ' + (item.read ? "" : "unread") + '" ><details><summary><span class="category">' + category + '</span><strong>' + escapeHtml(item.title) + '</strong><small>' + escapeHtml(date) + " · " + (item.read ? "Read" : "New") + '</small></summary><p>' + escapeHtml(item.message || "No additional details were included.") + '</p>' + (item.trackingComplete ? '<span class="wr-app-notice-complete">Tracking complete</span>' : "") + '</details></article>';
    }).join("");
    const enabled = Capacitor.isNativePlatform() && localStorage.getItem("wr-app-push-enabled") === "true";
    const pushAction = Capacitor.isNativePlatform()
      ? '<button type="button" class="wr-app-notification-action primary" data-wr-action="enable-push"><span>' + (enabled ? "✓" : "♢") + '</span><strong>' + (enabled ? "Notifications enabled on this device" : "Enable notifications on this device") + '</strong><small>' + (enabled ? "This device is subscribed to global announcements." : "Subscribe this device to global announcements.") + '</small></button>'
      : '<p class="wr-app-sheet-copy">Install the Android app to receive push notifications.</p>';
    const testAction = Capacitor.isNativePlatform()
      ? '<button type="button" class="wr-app-notification-action" data-wr-action="test-notification"><span>✓</span><strong>Test this device</strong><small>Schedules a local sample alert, not a public announcement.</small></button>'
      : "";
    return [
      '<section class="wr-app-page wr-app-notifications" aria-labelledby="wr-app-notifications-title">',
      '<p class="wr-app-page-kicker">Official bulletin</p><h2 id="wr-app-notifications-title">Notifications</h2>',
      '<p class="wr-app-page-intro">Global announcements sent to this device appear here. Open any alert to read its full details.</p>',
      '<div class="wr-app-global-notice"><strong>Global announcements</strong><p>Notices are delivered to subscribed devices. This inbox stores received alerts on this device.</p></div>',
      notificationStatusMessage ? '<p class="wr-app-status" role="status">' + escapeHtml(notificationStatusMessage) + '</p>' : "",
      '<div class="wr-app-notification-actions">' + pushAction + testAction + '</div>',
      '<div class="wr-app-page-section-title">Received on this device · ' + notificationHistory.length + " · " + unread + " new</div>",
      list || '<div class="wr-app-empty"><strong>No notifications yet</strong>Enable notifications above. Alerts will appear here after this device receives them.</div>',
      '<button type="button" class="wr-app-secondary-action" data-wr-action="preferences">Notification preferences</button>',
      unread ? '<button type="button" class="wr-app-secondary-action" data-wr-action="mark-read">Mark all as read</button>' : "",
      '</section>'
    ].join("");
  }

  function renderPreferences() {
    const preferences = loadPreferences();
    const rows = DEPARTMENTS.map(department => `
      <label class="wr-app-pref-row">
        <span>
          <strong>${escapeHtml(department.title)}</strong>
          <small>${escapeHtml(department.description)}</small>
        </span>
        <input type="checkbox" data-wr-pref="${escapeHtml(department.key)}" ${preferences[department.key] ? "checked" : ""} aria-label="Subscribe to ${escapeHtml(department.title)} notifications">
      </label>
    `).join("");

    return `
      ${sheetHeader("Notification preferences")}
      <div class="wr-app-global-notice">
        <strong>Global announcements · Always included</strong>
        <p>Major official announcements are not disabled by department subscription choices. Department switches below add the updates each user wants to follow.</p>
      </div>
      <div class="wr-app-sheet-section-title">Department subscriptions</div>
      ${rows}
      <p class="wr-app-sheet-copy" style="margin-top:14px">Preferences are saved on this device and synchronized to your verified account when signed in. Global announcements remain included regardless of these department switches.</p>
      <button type="button" class="wr-app-sheet-link" data-wr-action="back-to-notifications"><span class="symbol">‹</span><span class="copy"><strong>Back to notifications</strong></span></button>
    `;
  }

  function renderMore() {
    return `
      ${sheetHeader("More")}
      <p class="wr-app-sheet-copy">Additional government sections and application settings.</p>
      <div class="wr-app-sheet-section-title">Executive and policy records</div>
      <button type="button" class="wr-app-sheet-link" data-wr-route="orders"><span class="symbol">⌘</span><span class="copy"><strong>Executive Orders</strong><small>Orders issued by the Executive Office.</small></span><span>›</span></button>
      <button type="button" class="wr-app-sheet-link" data-wr-route="policies"><span class="symbol">▤</span><span class="copy"><strong>Policies</strong><small>Official policies and administrative records.</small></span><span>›</span></button>
      <div class="wr-app-sheet-section-title">Application settings</div>
      <button type="button" class="wr-app-sheet-link" data-wr-action="preferences"><span class="symbol">⚙</span><span class="copy"><strong>Notification preferences</strong><small>Manage department subscriptions.</small></span><span>›</span></button>
      <button type="button" class="wr-app-sheet-link" data-wr-action="theme"><span class="symbol">◐</span><span class="copy"><strong>Change appearance</strong><small>Switch the existing website theme.</small></span><span>›</span></button>
      <div class="wr-app-reading-label">The original Warrior Republic content and document records remain in the existing website source.</div>
    `;
  }

  function renderSheet() {
    const sheet = $("#wr-app-sheet");
    if (!sheet) return;
    if (sheetView === "notifications") sheet.innerHTML = renderNotifications();
    else if (sheetView === "preferences") sheet.innerHTML = renderPreferences();
    else sheet.innerHTML = renderMore();
  }

  function renderNotificationBadge() {
    const dot = $(".wr-app-unread-dot");
    if (!dot) return;
    dot.hidden = !notificationHistory.some(item => !item.read);
  }


  function refreshNotificationPage() {
    const main = $("#main");
    if (main && currentState.key === "notifications") main.innerHTML = renderNotifications();
    renderNotificationBadge();
  }

  function showNotificationPage(push = true) {
    closeSheet();
    if (push) routeStack.push({ ...currentState });
    currentState = { type: "app-page", key: "notifications", tab: "notifications" };
    setActiveTab("notifications");
    refreshNotificationPage();
    const main = $("#main");
    if (main) { main.focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: "instant" }); }
  }

  function openNotifications() { showNotificationPage(); }
  function updateReadingMode() {
    const reading = Boolean($("#reader.open") || $("#pdfViewer.open"));
    document.body.classList.toggle("wr-reading-document", reading);
  }

  function handleBackButton() {
    if (sheetView) {
      closeSheet();
      return;
    }
    const pdfViewer = $("#pdfViewer.open");
    if (pdfViewer) {
      const closePdf = $('[data-pdf-act="close"]');
      if (closePdf) closePdf.click();
      return;
    }
    const reader = $("#reader.open");
    if (reader) {
      const closeReader = $('[data-act="close-reader"]');
      if (closeReader) closeReader.click();
      return;
    }
    const previous = routeStack.pop();
    if (previous) {
      currentState = previous;
      if (previous.type === "hub") showHub(previous.hub, false);
      else if (previous.type === "app-page" && previous.key === "welcome") showWelcome();
      else if (previous.type === "app-page" && previous.key === "notifications") showNotificationPage(false);
      else if (previous.type === "app-page" && previous.key === "more") showMorePage(false);
      else if (previous.type === "app-page" && previous.key === "settings") showAppSettings(false);
      else {
        setActiveTab(previous.tab || "home");
        if (typeof window.navigate === "function") window.navigate(previous.key || "overview");
      }
      return;
    }
    if (currentState.type === "app-page" && currentState.key === "welcome") return;
    if (currentState.type === "hub" || currentState.type === "app-page" || currentState.key !== "overview") {
      goHome();
      return;
    }
    if (Capacitor.isNativePlatform()) App.exitApp();
  }

  function registerOfficialNotification(item) {
    if (!item || typeof item.title !== "string" || !item.title.trim()) return;
    const id = String(item.id || item.eventId || Date.now());
    const previous = notificationHistory.find(old => old.id === id);
    const record = {
      id,
      category: String(item.category || previous?.category || "general").slice(0, 48),
      department: String(item.department || previous?.department || "Official announcement").slice(0, 80),
      status: String(item.status || previous?.status || "published").slice(0, 40),
      title: item.title.slice(0, 160),
      message: String(item.message || "").slice(0, 800),
      isGlobal: item.isGlobal === true || previous?.isGlobal === true,
      trackingComplete: item.trackingComplete === true || previous?.trackingComplete === true,
      read: typeof item.read === "boolean" ? item.read : Boolean(previous?.read),
      createdAt: item.createdAt || previous?.createdAt || new Date().toISOString()
    };
    notificationHistory = [record, ...notificationHistory.filter(old => old.id !== record.id)].slice(0, 100);
    saveHistory();
    renderNotificationBadge();
  }


  function handleIncomingPush(notification, showTray = true) {
    const data = notification && notification.data ? notification.data : {};
    const title = String(notification && notification.title || data.lawTitle || "Official update");
    const message = String(notification && notification.body || "");
    if (!message && title === "Official update" && !data.eventId) return;

    registerOfficialNotification({
      id: data.eventId || data.messageId || notification.id || `${title}:${message}`,
      title,
      message,
      department: data.department || "Republic-wide",
      category: data.category || "announcement",
      status: data.status || "published",
      isGlobal: data.isGlobal === "true" || data.isGlobal === true || !data.department,
      trackingComplete: data.trackingComplete === "true" || data.trackingComplete === true,
      createdAt: new Date().toISOString()
    });
    if (currentState.key === "notifications") refreshNotificationPage();

    // Android displays notification-payload messages itself while the app is
    // backgrounded. Only mirror foreground receipt into the tray; a tap event
    // must never schedule a second copy of the same notification.
    if (showTray && Capacitor.isNativePlatform()) {
      const notificationId = Math.max(1, Date.now() % 2147483647);
      LocalNotifications.createChannel({
        id: "official_updates",
        name: "Official updates",
        description: "Official Warrior Republic announcements.",
        importance: 4,
        visibility: 1,
        vibration: true,
        lights: true,
        lightColor: "#D5B46B"
      }).then(() => LocalNotifications.schedule({
        notifications: [{
          id: notificationId,
          title,
          body: message,
          channelId: "official_updates",
          smallIcon: "wr_notification_icon",
          iconColor: "#D5B46B",
          schedule: { at: new Date(Date.now() + 250) },
          extra: data
        }]
      })).catch(error => console.warn("Could not display foreground push notification:", error));
    }

  }

  async function sendTestNotification() {
    if (!Capacitor.isNativePlatform()) {
      throw new Error("The test notification is available in the installed Android app.");
    }

    let permission = await LocalNotifications.checkPermissions();
    if (permission.display !== "granted") {
      permission = await LocalNotifications.requestPermissions();
    }
    if (permission.display !== "granted") {
      throw new Error("Android notification permission was not granted. Enable notifications in your device settings and try again.");
    }

    await LocalNotifications.createChannel({
      id: "official_updates",
      name: "Official updates",
      description: "Official Warrior Republic announcements and local notification tests.",
      importance: 4,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: "#D5B46B"
    });

    const notificationId = Math.max(1, Date.now() % 2147483647);
    const title = "Warrior Republic — Test Alert";
    const message = "Success! Your Android notification is working. This is a local test, not an official announcement.";

    await LocalNotifications.schedule({
      notifications: [{
        id: notificationId,
        title,
        body: message,
        channelId: "official_updates",
        smallIcon: "wr_notification_icon",
        iconColor: "#D5B46B",
        schedule: { at: new Date(Date.now() + 1500) },
        extra: { type: "local-test", category: "test" }
      }]
    });

    notificationStatusMessage = "Local test alert scheduled. Check your Android notification shade; this does not verify Firebase delivery.";

  }


  function handleNotificationTap(notification) {
    if (!notification || (!notification.title && !notification.body)) return;
    handleIncomingPush(notification, false);
    openNotifications();
  }

  function configureFirebaseSession() {
    if (!FirebaseRuntime.configured) {
      notificationStatusMessage = "Push notifications are not configured in this app build.";
      return;
    }
    FirebaseRuntime.configurePushListeners(handleIncomingPush, handleNotificationTap);
    const restoreSubscriptions = () => FirebaseRuntime.restorePushSubscriptions(loadPreferences()).catch(error => {
      notificationStatusMessage = "Could not restore this device notification subscription: " + (error.message || "Unknown error");
      if (currentState.key === "notifications") refreshNotificationPage();
    });
    const syncDeliveredNotifications = () => FirebaseRuntime.getDeliveredNotifications()
      .then(items => items.forEach(item => handleIncomingPush(item, false)))
      .catch(error => console.warn("Could not sync notifications currently in the Android tray:", error));
    restoreSubscriptions();
    syncDeliveredNotifications();
    if (Capacitor.isNativePlatform()) {
      App.addListener("appStateChange", state => {
        if (state && state.isActive) {
          restoreSubscriptions();
          syncDeliveredNotifications();
        }
      }).catch(error => console.warn("Could not register notification resume handler:", error));
    }
  }
  function bindEvents() {

    document.addEventListener("click", event => {
      const navButton = event.target.closest("[data-wr-tab]");
      if (navButton) {
        const tab = navButton.dataset.wrTab;
        if (tab === "home") goHome();
        else if (tab === "notifications") showNotificationPage();
        else if (tab === "more") showMorePage();
        return;
      }

      const appHub = event.target.closest("[data-wr-hub]");
      if (appHub) {
        event.preventDefault();
        showHub(appHub.dataset.wrHub);
        return;
      }

      const appRoute = event.target.closest("[data-wr-route]");
      if (appRoute) {
        event.preventDefault();
        const route = appRoute.dataset.wrRoute;
        closeSheet();
        routeTo(route);
        return;
      }

      const action = event.target.closest("[data-wr-action]");
      if (action) {
        const name = action.dataset.wrAction;
        if (name === "enter-app") {
          try { localStorage.setItem("wr-app-welcome-seen", "true"); } catch (error) {
            console.warn("Could not save first-launch state:", error);
          }
          showHub("governance", false);
        }
        else if (name === "notifications") openNotifications();
        else if (name === "app-settings") showAppSettings();
        else if (name === "back-to-more") showMorePage(false);
        else if (name === "close-sheet") closeSheet();
        else if (name === "preferences") {
          returnSheetView = currentState.key === "notifications" ? "notifications" : "more";
          setSheet("preferences");
        }
        else if (name === "back-to-notifications") {
          const destination = returnSheetView || "notifications";
          if (destination === "more") {
            closeSheet();
            showMorePage(false);
          } else { closeSheet(); showNotificationPage(false); }
        }
        else if (name === "theme") {
          closeSheet();
          const themeButton = $("#themeBtn");
          if (themeButton) themeButton.click();
        }
        else if (name === "mark-read") {
          notificationHistory = notificationHistory.map(item => ({ ...item, read: true }));
          saveHistory();
          renderNotificationBadge();
          if (currentState.key === "notifications") refreshNotificationPage(); else renderSheet();
        }
        else if (name === "test-notification") {
          notificationStatusMessage = "Preparing your Android test alert…";
          if (currentState.key === "notifications") refreshNotificationPage(); else renderSheet();
          sendTestNotification().catch(error => {
            notificationStatusMessage = "Test notification not scheduled: " + (error.message || "Unknown error");
          }).finally(() => {
            if (currentState.key === "notifications") refreshNotificationPage(); else if (sheetView) renderSheet();
          });
        }
        else if (name === "enable-push") {
          notificationStatusMessage = "Registering this Android device…";
          if (currentState.key === "notifications") refreshNotificationPage(); else renderSheet();
          FirebaseRuntime.enablePush(loadPreferences()).then(() => {
            notificationStatusMessage = "This device is subscribed to global announcements.";
          }).catch(error => {
            notificationStatusMessage = error.message || "Push registration failed.";
          }).finally(() => {
            if (currentState.key === "notifications") refreshNotificationPage(); else if (sheetView) renderSheet();
          });
        }
        return;
      }

      if (event.target.id === "wr-app-sheet-backdrop") closeSheet();
    });

    document.addEventListener("change", event => {
      const preferenceInput = event.target.closest("[data-wr-pref]");
      if (preferenceInput) {
        const preferences = loadPreferences();
        preferences[preferenceInput.dataset.wrPref] = preferenceInput.checked;
        savePreferences(preferences);
        return;
      }

      const settingInput = event.target.closest("[data-wr-setting]");
      if (settingInput) {
        const settings = loadAppSettings();
        const key = settingInput.dataset.wrSetting;
        settings[key] = settingInput.type === "checkbox" ? settingInput.checked : settingInput.value;
        saveAppSettings(settings);
      }
    });

    document.addEventListener("click", event => {
      const existingNav = event.target.closest("[data-nav]");
      if (!existingNav) return;
      const route = existingNav.dataset.nav;
      if (route === "overview" && currentState.key === "overview") return;
      routeStack.push({ ...currentState });
      const tab = tabForRoute(route);
      currentState = { type: "route", key: route, tab };
      setActiveTab(tab);
    }, true);

    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && sheetView) closeSheet();
    });

    window.addEventListener("wr:official-notification", event => {
      registerOfficialNotification(event.detail);
      if (currentState.key === "notifications") refreshNotificationPage();
    });
  }

  function boot() {
    insertChrome();
    applyAppSettings();
    bindEvents();
    configureFirebaseSession();
    const observer = new MutationObserver(updateReadingMode);
    ["reader", "pdfViewer"].forEach(id => {
      const element = document.getElementById(id);
      if (element) observer.observe(element, { attributes: true, attributeFilter: ["class"] });
    });
    updateReadingMode();
    let hasEnteredApp = false;
    try { hasEnteredApp = localStorage.getItem("wr-app-welcome-seen") === "true"; } catch (_) {}
    if (hasEnteredApp) showHub("governance", false);
    else showWelcome();

    if (Capacitor.isNativePlatform()) {
      App.addListener("backButton", handleBackButton).catch(error => {
        console.warn("Could not register Android back-button handler:", error);
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();