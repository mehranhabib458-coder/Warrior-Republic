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
  let signedInUser = null;
  let unsubscribeConversations = null;
  let unsubscribeMessages = null;
  let activeConversationId = null;
  let conversationCache = [];
  let memberDirectory = [];
  let chatStatusMessage = "";
  let notificationStatusMessage = "";

  const $ = (selector, root = document) => root.querySelector(selector);

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  const APP_SETTING_DEFAULTS = {
    reduceMotion: false,
    dataSaver: false,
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
    document.body.classList.toggle("wr-data-saver", Boolean(settings.dataSaver));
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

  function formatChatDate(value) {
    if (!value) return "";
    const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }

  function renderConversationList() {
    const target = $("#wr-chat-conversations");
    if (!target) return;
    if (!conversationCache.length) {
      target.innerHTML = '<div class="wr-app-empty"><strong>No conversations yet</strong>Start a private conversation with a verified member below.</div>';
      return;
    }
    target.innerHTML = conversationCache.map(item => {
      const otherId = (item.memberIds || []).find(id => id !== (signedInUser && signedInUser.uid));
      const person = memberDirectory.find(member => member.uid === otherId);
      const name = person ? person.displayName : "Verified member";
      return `
        <button type="button" class="wr-app-chat-row" data-wr-open-chat="${escapeHtml(item.conversationId)}">
          <span class="wr-app-chat-avatar" aria-hidden="true">✉</span>
          <span class="wr-app-chat-copy">
            <strong>${escapeHtml(name)}</strong>
            <small>${escapeHtml(item.lastMessagePreview || "Conversation started")}</small>
          </span>
          <span class="wr-app-chat-time">${escapeHtml(formatChatDate(item.lastMessageAt || item.updatedAt))}</span>
        </button>
      `;
    }).join("");
  }

  function renderMemberDirectory() {
    const target = $("#wr-chat-directory");
    if (!target) return;
    if (!memberDirectory.length) {
      target.innerHTML = '<div class="wr-app-empty"><strong>No other verified members are available</strong>Ask an administrator to provision authorized accounts before direct messaging.</div>';
      return;
    }
    target.innerHTML = memberDirectory.map(member => `
      <button type="button" class="wr-app-chat-row" data-wr-chat-user="${escapeHtml(member.uid)}">
        <span class="wr-app-chat-avatar" aria-hidden="true">♙</span>
        <span class="wr-app-chat-copy">
          <strong>${escapeHtml(member.displayName)}</strong>
          <small>${escapeHtml(member.institutionalRole || "Verified member")}</small>
        </span>
        <span class="wr-app-chat-start">Message</span>
      </button>
    `).join("");
  }

  function showChatInbox() {
    activeConversationId = null;
    if (unsubscribeMessages) {
      unsubscribeMessages();
      unsubscribeMessages = null;
    }
    if (unsubscribeConversations) {
      unsubscribeConversations();
      unsubscribeConversations = null;
    }
    const main = $("#main");
    if (!main || !signedInUser) return;
    conversationCache = [];
    memberDirectory = [];
    main.innerHTML = `
      <section class="wr-app-page" aria-labelledby="wr-app-chat-title">
        <div class="wr-app-chat-account">
          <div><p class="wr-app-page-kicker">Secure member area</p><h2 id="wr-app-chat-title">Chats</h2></div>
          <button type="button" class="wr-app-secondary-action" data-wr-action="chat-signout">Sign out</button>
        </div>
        <p class="wr-app-page-intro">Signed in as ${escapeHtml(signedInUser.email || "Verified member")}.</p>
        <div id="wr-chat-status" class="wr-app-chat-status" role="status">${escapeHtml(chatStatusMessage)}</div>
        <div class="wr-app-page-section-title">Your conversations</div>
        <div id="wr-chat-conversations"><div class="wr-app-empty">Loading conversations…</div></div>
        <div class="wr-app-page-section-title">Verified members</div>
        <div id="wr-chat-directory"><div class="wr-app-empty">Loading authorized members…</div></div>
        <p class="wr-app-page-note">Only administrator-provisioned accounts can participate. Messages are delivered through the authenticated Warrior Republic backend.</p>
      </section>
    `;
    main.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });

    try {
      unsubscribeConversations = FirebaseRuntime.subscribeConversations(
        signedInUser.uid,
        items => {
          conversationCache = items;
          renderConversationList();
        },
        error => {
          chatStatusMessage = error.message || "Could not load conversations.";
          const status = $("#wr-chat-status");
          if (status) status.textContent = chatStatusMessage;
        }
      );
    } catch (error) {
      chatStatusMessage = error.message;
    }

    FirebaseRuntime.listVerifiedMembers().then(result => {
      memberDirectory = Array.isArray(result.members) ? result.members : [];
      renderConversationList();
      renderMemberDirectory();
    }).catch(error => {
      const target = $("#wr-chat-directory");
      if (target) target.innerHTML = `<div class="wr-app-empty"><strong>Member directory unavailable</strong>${escapeHtml(error.message)}</div>`;
    });
  }

  function showChatThread(conversationId, push = true) {
    if (!signedInUser) return showChats(false);
    if (push) routeStack.push({ ...currentState });
    activeConversationId = conversationId;
    const main = $("#main");
    if (!main) return;
    if (unsubscribeMessages) unsubscribeMessages();

    const conversation = conversationCache.find(item => item.conversationId === conversationId);
    const otherId = conversation && (conversation.memberIds || []).find(id => id !== signedInUser.uid);
    const person = memberDirectory.find(member => member.uid === otherId);
    const title = person ? person.displayName : "Private conversation";
    main.innerHTML = `
      <section class="wr-app-page wr-app-chat-thread" aria-labelledby="wr-chat-thread-title">
        <button type="button" class="wr-app-secondary-action" data-wr-action="chat-back">← All chats</button>
        <p class="wr-app-page-kicker">Private conversation</p>
        <h2 id="wr-chat-thread-title">${escapeHtml(title)}</h2>
        <div id="wr-chat-messages" class="wr-app-chat-messages" aria-live="polite">
          <div class="wr-app-empty">Loading messages…</div>
        </div>
        <form class="wr-app-chat-compose" data-wr-chat-send>
          <label class="wr-app-sr-only" for="wr-chat-message-input">Write a message</label>
          <textarea id="wr-chat-message-input" name="message" maxlength="4000" rows="2" placeholder="Write a private message…" required></textarea>
          <button type="submit">Send</button>
        </form>
        <div id="wr-chat-thread-status" class="wr-app-chat-status" role="status"></div>
      </section>
    `;
    main.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });

    FirebaseRuntime.markConversationRead(conversationId).catch(error => {
      console.warn("Could not mark the conversation as read:", error);
    });
    unsubscribeMessages = FirebaseRuntime.subscribeMessages(
      conversationId,
      messages => {
        const target = $("#wr-chat-messages");
        if (!target) return;
        if (!messages.length) {
          target.innerHTML = '<div class="wr-app-empty"><strong>Start the conversation</strong>Send the first private message below.</div>';
          return;
        }
        target.innerHTML = messages.map(item => {
          const mine = item.senderUid === signedInUser.uid;
          return `
            <article class="wr-app-chat-bubble ${mine ? "mine" : "theirs"}">
              <p>${escapeHtml(item.body)}</p>
              <time>${escapeHtml(formatChatDate(item.createdAt))}</time>
            </article>
          `;
        }).join("");
        target.scrollTop = target.scrollHeight;
      },
      error => {
        const status = $("#wr-chat-thread-status");
        if (status) status.textContent = error.message || "Could not load messages.";
      }
    );
  }

  function showChats(push = true) {
    closeSheet();
    if (push) routeStack.push({ ...currentState });
    currentState = { type: "app-page", key: "chats", tab: "chats" };
    setActiveTab("chats");
    const main = $("#main");
    if (!main) return;

    if (!FirebaseRuntime.configured) {
      main.innerHTML = `
        <section class="wr-app-page" aria-labelledby="wr-app-chat-title">
          <p class="wr-app-page-kicker">Secure conversations</p>
          <h2 id="wr-app-chat-title">Chats</h2>
          <div class="wr-app-chat-empty">
            <div class="wr-app-chat-empty-icon" aria-hidden="true">✉</div>
            <h3>Messaging service configuration required</h3>
            <p>The secure account, conversation and delivery services are implemented in the project. Add the real Firebase web and Android configuration and deploy the backend to activate sign-in and private messaging.</p>
          </div>
          <p class="wr-app-page-note">This build uses example Firebase settings only. It will not send or receive messages until the real project is configured.</p>
        </section>
      `;
    } else if (!signedInUser) {
      main.innerHTML = `
        <section class="wr-app-page" aria-labelledby="wr-app-chat-title">
          <p class="wr-app-page-kicker">Authorized members only</p>
          <h2 id="wr-app-chat-title">Chats</h2>
          <p class="wr-app-page-intro">Sign in using an administrator-issued Warrior Republic account.</p>
          <form class="wr-app-login-form" data-wr-chat-login>
            <label>Email address<input type="email" name="email" autocomplete="username" required></label>
            <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
            <button type="submit">Sign in securely</button>
          </form>
          <div id="wr-chat-status" class="wr-app-chat-status" role="status">${escapeHtml(chatStatusMessage)}</div>
          <p class="wr-app-page-note">There is no public registration form. An administrator must first create and verify each member account.</p>
        </section>
      `;
    } else {
      showChatInbox();
    }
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
        <h2 id="wr-app-settings-title">App Optimization</h2>
        <p class="wr-app-page-intro">Adjust the mobile experience on this device. These settings do not change official records or the website's source content.</p>
        <div class="wr-app-settings-group">
          <label class="wr-app-setting-row">
            <span><strong>Reduce motion</strong><small>Minimize transitions and animated effects.</small></span>
            <input type="checkbox" data-wr-setting="reduceMotion" ${settings.reduceMotion ? "checked" : ""}>
          </label>
          <label class="wr-app-setting-row">
            <span><strong>Data saver</strong><small>Reduce decorative visual effects and background motion.</small></span>
            <input type="checkbox" data-wr-setting="dataSaver" ${settings.dataSaver ? "checked" : ""}>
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
            <strong>App Optimization</strong>
            <span>Manage motion, data saver, compact layout and text size.</span>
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
      <button type="button" class="wr-app-tab" data-wr-tab="chats" aria-current="false"><span class="wr-app-tab-icon" aria-hidden="true">✉</span><span>Chats</span></button>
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
    const unread = notificationHistory.filter(item => !item.read);
    const list = notificationHistory.map(item => `
      <article class="wr-app-notice-card ${item.read ? "" : "unread"}">
        <div class="category">${escapeHtml(item.department || "Official announcement")} · ${escapeHtml(String(item.status || "published").replaceAll("_", " "))}</div>
        <h3>${escapeHtml(item.title)}</h3>
        <p>${escapeHtml(item.message || "")}</p>
        ${item.trackingComplete ? '<span class="wr-app-notice-complete">Tracking complete</span>' : ""}
      </article>
    `).join("");

    const pushAction = Capacitor.isNativePlatform()
      ? '<button type="button" class="wr-app-sheet-link" data-wr-action="enable-push"><span class="symbol">♢</span><span class="copy"><strong>Enable notifications on this device</strong><small>Subscribe this device to global announcements and selected department topics.</small></span><span>›</span></button>'
      : '<p class="wr-app-sheet-copy">Install the Android app to receive push notifications.</p>';

    const testAction = Capacitor.isNativePlatform()
      ? '<button type="button" class="wr-app-sheet-link" data-wr-action="test-notification"><span class="symbol">✓</span><span class="copy"><strong>Send a test notification</strong><small>Show a real sample alert on this Android device. No sign-in required.</small></span><span>›</span></button>'
      : "";

    return `
      ${sheetHeader("Notifications")}
      <div class="wr-app-global-notice">
        <strong>Global official announcements</strong>
        <p>Major laws, constitutional changes, designated court rulings and other critical announcements are delivered to every subscribed app account, regardless of department preferences.</p>
      </div>
      ${notificationStatusMessage ? `<p class="wr-app-chat-status" role="status">${escapeHtml(notificationStatusMessage)}</p>` : ""}
      ${testAction}
      ${pushAction}
      <div class="wr-app-sheet-section-title">Official notification history · ${notificationHistory.length}</div>
      ${list || '<div class="wr-app-empty"><strong>You are all caught up.</strong>No official announcements have been published to this app yet.</div>'}
      <button type="button" class="wr-app-sheet-link" data-wr-action="preferences">
        <span class="symbol" aria-hidden="true">⚙</span>
        <span class="copy"><strong>Manage department subscriptions</strong><small>Choose which department updates to follow.</small></span>
        <span aria-hidden="true">›</span>
      </button>
      ${unread.length ? '<button type="button" class="wr-app-sheet-link" data-wr-action="mark-read"><span class="symbol">✓</span><span class="copy"><strong>Mark all as read</strong></span></button>' : ""}
    `;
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

  function openNotifications() {
    setActiveTab(activeTab);
    setSheet("notifications");
  }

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
      else if (previous.type === "app-page" && previous.key === "chats") showChats(false);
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

  async function syncOfficialNotificationFeed() {
    if (!signedInUser || !FirebaseRuntime.configured) return;
    const result = await FirebaseRuntime.getNotificationFeed();
    (result.notifications || []).reverse().forEach(item => {
      registerOfficialNotification({ ...item, id: item.eventId });
    });
    if (sheetView === "notifications") renderSheet();
  }

  function handleIncomingPush(notification) {
    const data = notification && notification.data ? notification.data : {};
    if (data.kind === "chat") return;
    const title = String(notification && notification.title || "Official update");
    const message = String(notification && notification.body || "");
    if (!message && title === "Official update" && !data.eventId) return;

    registerOfficialNotification({
      id: data.eventId || data.messageId || `fcm-${Date.now()}`,
      title,
      message,
      department: data.department || "Republic-wide",
      category: data.category || "announcement",
      status: data.status || "published",
      isGlobal: data.isGlobal === "true" || data.isGlobal === true || !data.department,
      trackingComplete: data.trackingComplete === "true" || data.trackingComplete === true,
      createdAt: new Date().toISOString()
    });
    if (sheetView === "notifications") renderSheet();

    // FCM notification payloads are shown by Android while the app is in the
    // background, but the native messaging plugin only emits an event while
    // the app is open. Mirror that foreground event into the system tray.
    if (Capacitor.isNativePlatform()) {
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

    if (signedInUser && data.eventId) syncOfficialNotificationFeed().catch(error => console.warn(error));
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

    registerOfficialNotification({
      id: `local-test-${notificationId}`,
      category: "test",
      department: "Application test",
      status: "delivered",
      title,
      message,
      isGlobal: false,
      read: false,
      createdAt: new Date().toISOString()
    });
    notificationStatusMessage = "Test alert scheduled. Check your Android notification shade.";
  }

  function handleNotificationTap(notification) {
    const data = notification && notification.data ? notification.data : {};
    if (data.kind === "chat" && data.conversationId && signedInUser) {
      if (unsubscribeConversations) {
        unsubscribeConversations();
        unsubscribeConversations = null;
      }
      showChats(false);
      showChatThread(data.conversationId, false);
      return;
    }
    if (data.eventId || notification.title || notification.body) {
      handleIncomingPush(notification);
      openNotifications();
    }
  }

  function configureFirebaseSession() {
    if (!FirebaseRuntime.configured) return;
    FirebaseRuntime.configurePushListeners(handleIncomingPush, handleNotificationTap);
    FirebaseRuntime.restorePushSubscriptions(loadPreferences()).catch(error => {
      console.warn("Could not restore announcement topic subscriptions:", error);
    });
    FirebaseRuntime.watchAuth(user => {
      signedInUser = user || null;
      if (!signedInUser) {
        if (unsubscribeConversations) unsubscribeConversations();
        if (unsubscribeMessages) unsubscribeMessages();
        unsubscribeConversations = null;
        unsubscribeMessages = null;
        activeConversationId = null;
      } else {
        chatStatusMessage = "";
        FirebaseRuntime.updateNotificationPreferences(loadPreferences()).catch(error => {
          console.warn("Could not sync member notification preferences:", error);
        });
        syncOfficialNotificationFeed().catch(error => {
          console.warn("Could not load official notification history:", error);
        });
      }
      if (currentState.type === "app-page" && currentState.key === "chats") showChats(false);
      if (sheetView === "notifications") renderSheet();
    });
  }

  function bindEvents() {
    document.addEventListener("submit", async event => {
      const loginForm = event.target.closest("[data-wr-chat-login]");
      if (loginForm) {
        event.preventDefault();
        const email = String(new FormData(loginForm).get("email") || "").trim();
        const password = String(new FormData(loginForm).get("password") || "");
        chatStatusMessage = "Signing in…";
        const status = $("#wr-chat-status");
        if (status) status.textContent = chatStatusMessage;
        try {
          await FirebaseRuntime.signIn(email, password);
          chatStatusMessage = "";
          showChats(false);
        } catch (error) {
          chatStatusMessage = error.message || "Sign-in failed.";
          const currentStatus = $("#wr-chat-status");
          if (currentStatus) currentStatus.textContent = chatStatusMessage;
        }
        return;
      }

      const sendForm = event.target.closest("[data-wr-chat-send]");
      if (sendForm) {
        event.preventDefault();
        if (!activeConversationId || !signedInUser) return;
        const field = sendForm.querySelector("textarea[name='message']");
        const button = sendForm.querySelector("button[type='submit']");
        const body = String(field && field.value || "").trim();
        if (!body) return;
        if (button) button.disabled = true;
        const status = $("#wr-chat-thread-status");
        if (status) status.textContent = "Sending…";
        try {
          await FirebaseRuntime.sendMessage(activeConversationId, body);
          if (field) field.value = "";
          if (status) status.textContent = "";
        } catch (error) {
          if (status) status.textContent = error.message || "Message could not be sent.";
        } finally {
          if (button) button.disabled = false;
        }
        return;
      }
    });

    document.addEventListener("click", event => {
      const navButton = event.target.closest("[data-wr-tab]");
      if (navButton) {
        const tab = navButton.dataset.wrTab;
        if (tab === "home") goHome();
        else if (tab === "chats") showChats();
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

      const startChat = event.target.closest("[data-wr-chat-user]");
      if (startChat) {
        event.preventDefault();
        const recipientUid = startChat.dataset.wrChatUser;
        startChat.disabled = true;
        FirebaseRuntime.startConversation(recipientUid).then(result => {
          showChatThread(result.conversationId, true);
        }).catch(error => {
          chatStatusMessage = error.message || "Could not start this conversation.";
          const status = $("#wr-chat-status");
          if (status) status.textContent = chatStatusMessage;
        }).finally(() => { startChat.disabled = false; });
        return;
      }

      const openChat = event.target.closest("[data-wr-open-chat]");
      if (openChat) {
        event.preventDefault();
        showChatThread(openChat.dataset.wrOpenChat, true);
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
          returnSheetView = sheetView === "notifications" ? "notifications" : "more";
          setSheet("preferences");
        }
        else if (name === "back-to-notifications") {
          const destination = returnSheetView || "notifications";
          if (destination === "more") {
            closeSheet();
            showMorePage(false);
          } else setSheet(destination);
        }
        else if (name === "theme") {
          closeSheet();
          const themeButton = $("#themeBtn");
          if (themeButton) themeButton.click();
        }
        else if (name === "mark-read") {
          const unreadIds = notificationHistory.filter(item => !item.read).map(item => item.id);
          notificationHistory = notificationHistory.map(item => ({ ...item, read: true }));
          saveHistory();
          renderNotificationBadge();
          renderSheet();
          if (signedInUser && FirebaseRuntime.configured) {
            Promise.all(unreadIds.map(eventId => FirebaseRuntime.markNotificationRead(eventId)))
              .catch(error => console.warn("Could not synchronize read status:", error));
          }
        }
        else if (name === "test-notification") {
          notificationStatusMessage = "Preparing your Android test alert…";
          renderSheet();
          sendTestNotification().catch(error => {
            notificationStatusMessage = `Test notification not sent: ${error.message || "Unknown error"}`;
          }).finally(() => {
            if (sheetView === "notifications") renderSheet();
          });
        }
        else if (name === "enable-push") {
          notificationStatusMessage = "Registering this Android device…";
          renderSheet();
          FirebaseRuntime.enablePush(loadPreferences()).then(() => {
            notificationStatusMessage = "This device is subscribed to global announcements and selected departments.";
          }).catch(error => {
            notificationStatusMessage = error.message || "Push registration failed.";
          }).finally(() => {
            if (sheetView === "notifications") renderSheet();
          });
        }
        else if (name === "chat-signout") {
          chatStatusMessage = "Signing out…";
          FirebaseRuntime.signOut().then(() => {
            signedInUser = null;
            chatStatusMessage = "";
            showChats(false);
          }).catch(error => {
            chatStatusMessage = error.message || "Could not sign out.";
            const status = $("#wr-chat-status");
            if (status) status.textContent = chatStatusMessage;
          });
        }
        else if (name === "chat-back") {
          if (routeStack.length && routeStack[routeStack.length - 1].key === "chats") routeStack.pop();
          showChats(false);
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
      if (sheetView === "notifications") renderSheet();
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