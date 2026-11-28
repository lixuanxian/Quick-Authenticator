import { t } from "./i18n.js";
import { esc, icon, openDialog } from "./ui.js";

function accountLabel(account) {
  return account.issuer || account.name || t("unknown.service");
}

function avatarColor(name) {
  const colors = ["#385266", "#4b4268", "#3d574d", "#315e65", "#654951"];
  let hash = 0;
  for (const character of name.toLocaleLowerCase()) hash = (hash * 31 + character.codePointAt(0)) | 0;
  return colors[Math.abs(hash) % colors.length];
}

function menuAction(action, glyph, label, extra = "") {
  return `<button class="account-action ${extra}" type="button" data-action="${action}">${icon(glyph, 16)} ${t(label)}</button>`;
}

function renderCard(account, providerIcon) {
  const name = accountLabel(account);
  const initials = Array.from(name).slice(0, 2).join("").toUpperCase();
  const isHotp = account.account_type === "hotp";
  const countdown = `<div class="otp-timer" aria-hidden="true">
    <svg width="38" height="38" viewBox="0 0 40 40" fill="none">
      <circle cx="20" cy="20" r="16" class="otp-track" />
      <circle cx="20" cy="20" r="16" pathLength="100" class="otp-progress" transform="rotate(-90 20 20)" />
    </svg>
    <span class="otp-seconds"></span>
  </div>`;
  return `
    <article class="account-card otp-card" data-id="${esc(account.id)}">
      <div class="otp-card-header">
        <div class="otp-avatar" aria-hidden="true" style="background:${avatarColor(name)}">${providerIcon(account.issuer) || esc(initials)}</div>
        <div class="otp-identity">
          <h2 title="${esc(name)}">${esc(name)}</h2>
          ${account.issuer && account.name ? `<p title="${esc(account.name)}">${esc(account.name)}</p>` : ""}
        </div>
        ${isHotp ? `<span class="type-badge hotp">HOTP</span>` : ""}
        ${account.favorite ? `<span class="favorite-mark" title="${t("ui.favorites")}">${icon("star", 15)}</span>` : ""}
        <details class="account-menu">
          <summary class="icon-button" aria-label="${esc(t("ui.account.actions", name))}">${icon("more", 19)}</summary>
          <div class="account-menu-items">
            ${menuAction("favorite", "star", account.favorite ? "ui.unfavorite" : "ui.favorite")}
            ${menuAction("edit", "edit", "edit")}
            ${menuAction("qr", "qr", "show.qr")}
            ${menuAction("delete", "trash", "delete", "danger-action")}
          </div>
        </details>
      </div>
      <div class="otp-card-footer">
        <button type="button" class="otp-copy" data-action="copy" aria-label="${esc(t("ui.copy", name))}">
          <span class="otp-code">··· ···</span>
          <span class="otp-copy-icon">${icon("copy", 17)}</span>
        </button>
        ${isHotp ? `
          <button type="button" class="icon-button hotp-next" data-action="next"
            title="${t("hotp.refresh")}" aria-label="${t("hotp.refresh")}">${icon("next", 19)}</button>` : countdown}
      </div>
    </article>`;
}

function emptyState(query, favorites, hasAccounts) {
  const title = query ? "ui.no.results" : favorites ? "ui.no.favorites" : "empty.title";
  const detail = query ? "ui.no.results.detail" : favorites ? "ui.no.favorites.detail" : "ui.empty.detail";
  return `
    <div class="empty account-empty">
      <div class="empty-symbol">${icon(query ? "search" : favorites ? "star" : "shield", 30)}</div>
      <h2>${t(title)}</h2>
      <p>${t(detail)}</p>
      ${query ? `<button type="button" class="button-secondary" data-action="clear-search">${t("ui.clear.search")}</button>` : ""}
      ${!hasAccounts && !query && !favorites ? `<button type="button" class="button-primary" data-action="add">${icon("plus", 17)} ${t("add.account")}</button>` : ""}
    </div>`;
}

function formatCode(code) {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}`
    : code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}

function sameCardPresentation(a, b) {
  return a.name === b.name && a.issuer === b.issuer && a.account_type === b.account_type &&
    Boolean(a.favorite) === Boolean(b.favorite);
}

function sameCodeSettings(a, b) {
  return a.account_type === b.account_type && a.secret === b.secret && a.counter === b.counter &&
    a.algorithm === b.algorithm && a.digits === b.digits && a.period === b.period;
}

export function renderHome(content, { platform, getAccounts, preferences, mobileAdd, actions, providerIcon }) {
  content.classList.add("codes-page");
  content.innerHTML = `
    <header class="page-heading codes-heading">
      <div><h1 tabindex="-1">${t("ui.codes")}</h1><p id="visible-accounts" aria-live="polite"></p></div>
      <button type="button" class="button-primary desktop-add" data-action="add">${icon("plus", 19)} ${t("add.account")}</button>
    </header>
    <div class="code-toolbar">
      <div class="code-search">
        ${icon("search", 19)}
        <input id="search" type="search" placeholder="${t("search.placeholder")}"
          aria-label="${t("search.placeholder")}" autocomplete="off" />
      </div>
    </div>
    <div class="segmented codes-filters" role="group" aria-label="${t("ui.devices")}">
      <button type="button" data-filter="all">${t("ui.all")}</button>
      <button type="button" data-filter="favorites">${icon("star", 15)} ${t("ui.favorites")}</button>
    </div>
    <div class="accounts-list otp-grid" id="accounts-list"></div>`;

  const list = content.querySelector("#accounts-list");
  const search = content.querySelector("#search");
  const total = content.querySelector("#visible-accounts");
  const headerAdd = content.querySelector(".codes-heading [data-action='add']");
  const toolbar = content.querySelector(".code-toolbar");
  const filterbar = content.querySelector(".codes-filters");
  const filters = [...content.querySelectorAll("[data-filter]")];
  let cards = new Map();
  let openMenu;
  let accountSheet;
  search.value = preferences.query;

  function closeMenu(returnFocus = false) {
    if (!openMenu) return;
    if (returnFocus) openMenu.querySelector("summary").focus();
    openMenu.open = false;
    openMenu.classList.remove("opens-up");
    openMenu = undefined;
  }

  function onClickOutside(event) {
    if (openMenu && !openMenu.contains(event.target)) closeMenu();
  }

  function onEscape(event) {
    if (event.key === "Escape" && openMenu) {
      event.preventDefault();
      closeMenu(true);
    }
  }

  function tick() {
    if (document.hidden) return;
    const now = Math.floor(Date.now() / 1000);
    for (const card of cards.values()) {
      const { account, element, copy, label, code, timer } = card;
      const isHotp = account.account_type === "hotp";
      const period = account.period || 30;
      const slot = isHotp ? account.counter : Math.floor(now / period);
      if (timer && card.lastSecond !== now) {
        card.lastSecond = now;
        const remaining = period - now % period;
        timer.classList.toggle("is-expiring", remaining <= 5);
        timer.style.setProperty("--remaining", remaining / period * 100);
        timer.querySelector(".otp-seconds").textContent = `${remaining}s`;
      }
      if (card.slot === slot) continue;
      card.slot = slot;
      code.textContent = "··· ···";
      copy.setAttribute("aria-label", label);
      const request = Symbol();
      card.request = request;
      const pending = isHotp ? platform.generateHotp(account) : platform.generateTotp(account, now);
      pending.then((result) => {
        if (element.isConnected && card.request === request) {
          const formatted = formatCode(result.code);
          code.textContent = formatted;
          copy.setAttribute("aria-label", `${formatted} · ${label}`);
        }
      }).catch(() => {
        if (element.isConnected && card.request === request) code.textContent = "—";
      });
    }
  }

  function update() {
    const accounts = getAccounts();
    if (!accounts.length) {
      preferences.query = "";
      preferences.favorites = false;
      search.value = "";
    }
    const query = preferences.query.trim().toLocaleLowerCase();
    const favorites = preferences.favorites;
    const filtered = accounts.filter((account) => {
      if (favorites && !account.favorite) return false;
      return !query || [account.name || "", account.issuer || ""].some((item) => item.toLocaleLowerCase().includes(query));
    }).sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)));
    total.textContent = t("ui.account.count", filtered.length);
    toolbar.hidden = filterbar.hidden = !accounts.length;
    mobileAdd.hidden = !accounts.length;
    headerAdd.hidden = !accounts.length && !query && !favorites;
    filters.forEach((button) => button.setAttribute("aria-pressed", String((button.dataset.filter === "favorites") === favorites)));
    if (!filtered.length) {
      closeMenu();
      cards.clear();
      list.innerHTML = emptyState(query, favorites, accounts.length > 0);
      return;
    }
    list.querySelector(".account-empty")?.remove();
    const next = new Map();
    for (const account of filtered) {
      const existing = cards.get(account.id);
      if (existing && sameCardPresentation(existing.account, account)) {
        if (!sameCodeSettings(existing.account, account)) {
          existing.slot = undefined;
          existing.lastSecond = undefined;
          existing.request = undefined;
        }
        existing.account = account;
        next.set(account.id, existing);
      } else {
        const markup = document.createElement("template");
        markup.innerHTML = renderCard(account, providerIcon);
        const element = markup.content.firstElementChild;
        const copy = element.querySelector(".otp-copy");
        next.set(account.id, {
          element, account, copy, label: copy.getAttribute("aria-label"),
          code: element.querySelector(".otp-code"), timer: element.querySelector(".otp-timer"),
        });
      }
    }
    for (const [id, entry] of cards) {
      if (entry !== next.get(id)) entry.element.remove();
    }
    if (openMenu && !openMenu.isConnected) closeMenu();
    let cursor = list.firstElementChild;
    for (const { element } of next.values()) {
      if (element !== cursor) list.insertBefore(element, cursor);
      cursor = element.nextElementSibling;
    }
    cards = next;
    tick();
  }

  search.addEventListener("input", () => {
    preferences.query = search.value;
    update();
  });

  async function performAction(target, id, returnFocus = false) {
    const entry = cards.get(id);
    if (!entry) return;
    const action = target.dataset.action;
    if (action === "next") target.disabled = true;
    try {
      const success = await actions[action](entry.account);
      if (action === "copy" && success && target.isConnected) {
        target.classList.add("is-copied");
        const glyph = target.querySelector(".otp-copy-icon");
        glyph.innerHTML = icon("check", 17);
        clearTimeout(target.copyTimeout);
        target.copyTimeout = setTimeout(() => {
          target.classList.remove("is-copied");
          glyph.innerHTML = icon("copy", 17);
        }, 1200);
      }
      if (action === "favorite" && returnFocus && !entry.element.isConnected) {
        (cards.get(id)?.element.querySelector("summary") ?? filters.find((button) => button.getAttribute("aria-pressed") === "true"))?.focus();
      }
    } finally {
      if (action === "next") target.disabled = false;
    }
  }

  function showAccountSheet(summary) {
    const id = summary.closest(".otp-card").dataset.id;
    const entry = cards.get(id);
    if (!entry) return;
    const items = summary.parentElement.querySelector(".account-menu-items");
    const sheet = openDialog(accountLabel(entry.account), `<div class="account-sheet-actions">${items.innerHTML}</div>`);
    sheet.classList.add("account-sheet");
    accountSheet = sheet;
    sheet.addEventListener("close", () => {
      if (accountSheet === sheet) accountSheet = undefined;
    }, { once: true });
    sheet.querySelector(".account-sheet-actions").addEventListener("click", (event) => {
      const target = event.target.closest("[data-action]");
      if (!target) return;
      sheet.close();
      performAction(target, id, true);
    });
  }

  content.addEventListener("click", (event) => {
    const summary = event.target.closest(".account-menu > summary");
    if (summary) {
      event.preventDefault();
      const menu = summary.parentElement;
      const wasOpen = menu.open;
      closeMenu();
      if (document.documentElement.dataset.layout === "mobile") {
        showAccountSheet(summary);
        return;
      }
      if (!wasOpen) {
        openMenu = menu;
        menu.open = true;
        const popup = menu.querySelector(".account-menu-items").getBoundingClientRect();
        const bounds = content.getBoundingClientRect();
        if (popup.bottom > bounds.bottom && popup.top - bounds.top > bounds.bottom - popup.top) menu.classList.add("opens-up");
      }
      return;
    }
    const filter = event.target.closest("[data-filter]");
    if (filter) {
      preferences.favorites = filter.dataset.filter === "favorites";
      update();
      return;
    }
    const target = event.target.closest("[data-action]");
    if (!target) return;
    const action = target.dataset.action;
    if (action === "clear-search") {
      search.value = "";
      preferences.query = "";
      search.focus();
      update();
      return;
    }
    const card = target.closest(".otp-card");
    if (!card) {
      actions[action]?.();
      return;
    }
    const hadMenu = Boolean(openMenu);
    closeMenu(hadMenu);
    performAction(target, card.dataset.id, hadMenu);
  });

  document.addEventListener("click", onClickOutside);
  document.addEventListener("keydown", onEscape);
  update();
  return {
    tick, update,
    dispose() {
      if (accountSheet?.open) accountSheet.close();
      document.removeEventListener("click", onClickOutside);
      document.removeEventListener("keydown", onEscape);
    },
  };
}
