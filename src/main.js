import "./styles.css";
import "./mobile.css";
import { platform } from "./platform.js";
import { parseOktaVerifyUri, activateOktaVerify, isOktaVerifyUri } from "./okta-activate.js";
import { parseGoogleMigration, isGoogleMigrationUri } from "./google-migrate.js";
import { parseDuoUri, activateDuo, isDuoUri } from "./duo-activate.js";
import { hasMasterPassword, setMasterPassword, verifyMasterPassword, createPasskey, signChallenge, getPasskeys, deletePasskey } from "./passkey-store.js";
import { isPushSupported, getPushPermission, subscribePush, unsubscribePush, getCurrentSubscription, onPushAction, saveVapidKey, getPushConfig, respondToPush } from "./push-service.js";
import { t, initLang, setLang, getLang } from "./i18n.js";
import { AccountStoreError, VaultError } from "./account-store.js";
import { renderBackup } from "./backup-view.js";
import { renderHome } from "./home-view.js";
import { esc, icon, openDialog } from "./ui.js";
import { registerOfflineShell } from "./pwa.js";
import { renderVaultUnlock, showVaultSettings } from "./vault-view.js";
import { accountIdentity } from "./backup.js";

const app = document.getElementById("app");
const THEME_STORAGE_KEY = "totp_authenticator_theme";
const LAYOUT_STORAGE_KEY = "quick_auth_layout";
const THEME_BG = { dark: "#111a23", light: "#ffffff" };
const LAYOUT_OPTIONS = [["auto", "layout"], ["desktop", "device"], ["mobile", "phone"]];
const IDLE_TIMEOUT = 5 * 60 * 1000;
const colorScheme = window.matchMedia("(prefers-color-scheme: light)");
const compactViewport = window.matchMedia("(max-width: 639px)");
const homePreferences = { query: "", favorites: false };
let layoutPreference = "auto";
let accounts = [];
let accountState;
let storageError = false;
let vaultLocked = false;
let view = "home";
let editingId;
let activePanel;
let toastTimer;
let lastInteraction = Date.now();
let lockPending = false;

function savedTheme() {
  try { return localStorage.getItem(THEME_STORAGE_KEY); } catch { return null; }
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = THEME_BG[theme];
  window.AndroidBridge?.setStatusBarColor?.(THEME_BG[theme]);
  const control = app.querySelector("#btn-theme");
  if (control) control.innerHTML = icon(theme === "dark" ? "sun" : "moon", 18);
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch {}
  setTheme(next);
}

function applyLayout() {
  const prefersMobile = platform.isMobile || (!platform.isDesktop && compactViewport.matches);
  const layout = layoutPreference === "auto" ? (prefersMobile ? "mobile" : "desktop") : layoutPreference;
  document.documentElement.dataset.layout = layout;
  const button = app.querySelector("#btn-layout");
  if (button) {
    const label = t("layout.current", t(`layout.${layoutPreference}`));
    button.title = label;
    button.setAttribute("aria-label", label);
    button.innerHTML = icon(layout === "mobile" ? "phone" : "device", 19);
  }
}

function showLayoutOptions() {
  const dialog = openDialog(t("layout.title"), `<div class="layout-options">
    ${LAYOUT_OPTIONS.map(([value, glyph]) => `
      <button type="button" class="layout-option" data-layout-option="${value}"
        aria-pressed="${value === layoutPreference}" ${value === layoutPreference ? "autofocus" : ""}>
        ${icon(glyph, 19)}<span>${t(`layout.${value}`)}</span>${value === layoutPreference ? icon("check", 18) : ""}
      </button>`).join("")}
  </div>`);
  dialog.querySelector(".layout-options").addEventListener("click", (event) => {
    const option = event.target.closest("[data-layout-option]");
    if (!option) return;
    layoutPreference = option.dataset.layoutOption;
    try { localStorage.setItem(LAYOUT_STORAGE_KEY, layoutPreference); } catch {}
    applyLayout();
    dialog.close();
  });
}

function toggleLang() {
  const fields = [...app.querySelectorAll("main input[id], main textarea[id], main select[id]")]
    .filter((field) => field.type !== "file" && (field.type !== "password" || field.id === "f-secret") && field.id !== "search");
  const draft = fields.map((field) => [field.id, field.value]);
  const selectedTab = app.querySelector(".tab-btn.active")?.dataset.tab;
  const selectedType = app.querySelector(".type-btn.active")?.dataset.type;
  const advancedOpen = app.querySelector(".advanced-otp")?.open;
  const restoreMode = app.querySelector('[data-file-mode][aria-pressed="true"]')?.dataset.fileMode;
  const backupPanel = app.querySelector('[data-backup-panel][aria-pressed="true"]')?.dataset.backupPanel;
  setLang(getLang() === "zh" ? "en" : "zh");
  render();
  if (selectedTab) app.querySelector(`[data-tab="${selectedTab}"]`)?.click();
  if (selectedType) app.querySelector(`[data-type="${selectedType}"]`)?.click();
  if (advancedOpen !== undefined) app.querySelector(".advanced-otp").open = advancedOpen;
  if (backupPanel) app.querySelector(`[data-backup-panel="${backupPanel}"]`)?.click();
  if (restoreMode) app.querySelector(`[data-file-mode="${restoreMode}"]`)?.click();
  for (const [id, value] of draft) {
    const field = document.getElementById(id);
    if (!field) continue;
    field.value = value;
    field.dispatchEvent(new Event("input"));
  }
  app.querySelector("#btn-lang")?.focus();
}

function applyAccountState(state) {
  vaultLocked = false;
  accountState = state;
  accounts = state.accounts;
  activePanel?.update?.();
}

async function updateAccountState(change) {
  const state = await platform.accountStore.update(async (current) => {
    const next = await change(current);
    if (next.accounts !== current.accounts && next.sync && next.sync === current.sync) {
      return { ...next, sync: { ...next.sync, pending: true } };
    }
    return next;
  });
  applyAccountState(state);
  return state;
}

async function loadAccounts() {
  storageError = false;
  render();
  try {
    const previous = accountState;
    const state = await platform.accountStore.load();
    if (accountState === previous) applyAccountState(state);
  } catch (error) {
    if (error instanceof VaultError && error.reason === "locked") enterVaultLock();
    else storageError = true;
  }
  render();
}

function enterVaultLock() {
  vaultLocked = true;
  accountState = undefined;
  accounts = [];
  homePreferences.query = "";
  homePreferences.favorites = false;
  editingId = undefined;
  view = "home";
  platform.stopScanner();
  document.querySelectorAll(".modal-overlay").forEach((overlay) => overlay.remove());
  document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
}

async function lockVault() {
  if (lockPending || !platform.accountStore.isProtected()) return;
  lockPending = true;
  const button = app.querySelector("#btn-lock-vault");
  if (button) button.disabled = true;
  try {
    await platform.accountStore.lock();
    enterVaultLock();
    render();
  } finally {
    lockPending = false;
  }
}

async function unlockVault(password) {
  applyAccountState(await platform.accountStore.unlock(password));
  lastInteraction = Date.now();
  render();
}

function configureVault() {
  const store = platform.accountStore;
  const protectedOnDisk = store.isProtected();
  showVaultSettings(protectedOnDisk, async (password) => {
    const state = protectedOnDisk ? await store.disableProtection(password) : await store.enableProtection(password);
    applyAccountState(state);
    lastInteraction = Date.now();
    render();
    notify(t(protectedOnDisk ? "vault.disabled" : "vault.enabled"));
  });
}

function renderShell() {
  const current = view === "backup" ? "backup" : ["passkeys", "add-passkey", "push-settings"].includes(view) ? "passkeys" : "home";
  const destinations = [
    ["home", "shield", "ui.codes"],
    ["passkeys", "key", "ui.passkeys"],
    ["backup", "backup", "ui.backup"],
  ];
  const native = platform.isDesktop;
  const languageCode = getLang() === "zh" ? "EN" : "中";
  return `
    <header class="app-chrome ${native ? "native-chrome" : ""}">
      <div class="chrome-inner">
        <button class="brand-button" type="button" data-go="home" aria-label="${t("app.name")}">
          <span class="brand-mark">${icon("shield", 21)}</span>
          <span class="brand-name">${t("app.name")}</span>
        </button>
        <div class="chrome-actions">
          ${accountState && platform.accountStore.isProtected() ? `
            <button type="button" class="icon-button" id="btn-lock-vault" title="${t("vault.lock")}" aria-label="${t("vault.lock")}">${icon("lock", 18)}</button>` : ""}
          <button type="button" class="icon-button" id="btn-layout" aria-haspopup="dialog"></button>
          <button type="button" class="icon-button" id="btn-theme" title="${t("settings.theme")}" aria-label="${t("settings.theme")}">
            ${icon(document.documentElement.dataset.theme === "light" ? "moon" : "sun", 18)}
          </button>
          <button type="button" class="icon-button language-button" id="btn-lang" title="${t("settings.language")}" aria-label="${languageCode} · ${t("settings.language")}">${languageCode}</button>
        </div>
      </div>
      ${native ? `<div class="window-controls">
        <button type="button" class="icon-button" id="btn-minimize" title="${t("ui.minimize")}" aria-label="${t("ui.minimize")}">−</button>
        <button type="button" class="icon-button" id="btn-maximize" title="${t("ui.maximize")}" aria-label="${t("ui.maximize")}">□</button>
        <button type="button" class="icon-button window-close" id="btn-close" title="${t("ui.close")}" aria-label="${t("ui.close")}">${icon("close", 16)}</button>
      </div>` : ""}
    </header>
    <div class="workspace">
      <aside class="side-panel">
        <nav aria-label="${t("ui.navigation")}" class="main-nav">
          ${destinations.map(([target, glyph, label]) => `
            <button type="button" class="nav-link" data-go="${target}" ${target === current ? 'aria-current="page"' : ""}>
              ${icon(glyph, 19)} <span>${t(label)}</span>
            </button>`).join("")}
        </nav>
        ${view === "home" && accountState ? `
          <button type="button" class="mobile-add button-primary" data-go="add" title="${t("add.account")}" aria-label="${t("add.account")}">${icon("plus", 25)}</button>` : ""}
        ${accountState ? `<div class="local-status"><span></span>${t("ui.status.local")}</div>` : ""}
      </aside>
      <main class="content" id="main-content"></main>
    </div>
    <div class="app-toast" role="status" id="app-toast"></div>`;
}

function goTo(destination) {
  if (view === destination) return;
  view = destination;
  render();
  const heading = app.querySelector("main h1, main h2");
  if (heading) {
    heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  }
}

function render() {
  activePanel?.dispose?.();
  activePanel = undefined;
  const shell = document.createElement("div");
  shell.className = `shell${platform.isDesktop ? " native-shell" : ""}`;
  shell.toggleAttribute("data-tab-bar", Boolean(accountState) && ["home", "passkeys", "backup"].includes(view));
  shell.innerHTML = renderShell();
  app.replaceChildren(shell);
  applyLayout();

  if (platform.isDesktop) {
    shell.querySelector(".app-chrome").addEventListener("mousedown", (event) => {
      if (event.button === 0 && !event.target.closest("button")) platform.startDragging();
    });
    shell.querySelector("#btn-close").addEventListener("click", () => platform.closeWindow());
    shell.querySelector("#btn-minimize").addEventListener("click", () => platform.minimizeWindow());
    shell.querySelector("#btn-maximize").addEventListener("click", () => platform.toggleMaximize());
  }
  shell.querySelector("#btn-layout").addEventListener("click", showLayoutOptions);
  shell.querySelector("#btn-theme").addEventListener("click", toggleTheme);
  shell.querySelector("#btn-lang").addEventListener("click", toggleLang);
  shell.querySelector("#btn-lock-vault")?.addEventListener("click", lockVault);
  shell.querySelectorAll("[data-go]").forEach((button) => {
    button.disabled = !accountState;
    button.addEventListener("click", () => goTo(button.dataset.go));
  });

  const content = shell.querySelector("#main-content");
  if (!accountState) {
    if (vaultLocked) {
      renderVaultUnlock(content, unlockVault);
      return;
    }
    content.innerHTML = `<div class="empty account-empty" role="${storageError ? "alert" : "status"}">
      ${storageError ? `<p>${t("ui.storage.error")}</p><button class="button-secondary" type="button">${t("ui.retry")}</button>`
        : `<div class="spinner"></div><p>${t("ui.loading")}</p>`}
    </div>`;
    content.querySelector("button")?.addEventListener("click", loadAccounts);
    return;
  }

  if (view === "home") {
    activePanel = renderHome(content, {
      platform,
      getAccounts: () => accounts,
      preferences: homePreferences,
      mobileAdd: shell.querySelector(".mobile-add"),
      providerIcon: getProviderIcon,
      actions: {
        add: () => goTo("add"),
        copy: copyCode,
        delete: deleteAccount,
        edit: (account) => { editingId = account.id; goTo("edit"); },
        favorite: toggleFavorite,
        next: refreshHotpCode,
        qr: showQrModal,
      },
    });
  } else if (view === "backup") {
    activePanel = renderBackup(content, {
      platform,
      getState: () => accountState,
      updateState: updateAccountState,
      confirm: showConfirm,
      configureVault,
      exportMigration: showMigrationExportModal,
    });
  } else if (view === "add" || view === "edit") renderForm(shell, view === "edit");
  else if (view === "passkeys") renderPasskeys(shell);
  else if (view === "add-passkey") renderAddPasskey(shell);
  else if (view === "push-settings") renderPushSettings(shell);
  const back = content.querySelector("#btn-back");
  back?.setAttribute("aria-label", t("ui.back"));
}

function notify(message, tone = "") {
  const toast = app.querySelector("#app-toast");
  toast.dataset.tone = tone;
  toast.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.textContent = ""; }, 2600);
}

async function appendAccounts(incoming) {
  let added = 0;
  await updateAccountState((state) => {
    const existing = new Set(state.accounts.map(accountIdentity));
    const unique = incoming.filter((account) => {
      const key = accountIdentity(account);
      if (existing.has(key)) return false;
      existing.add(key);
      return true;
    });
    added = unique.length;
    return added ? { ...state, accounts: [...state.accounts, ...unique] } : state;
  });
  return added;
}

function reportStorageError(error, fallback) {
  if (error instanceof AccountStoreError) showAlert(t("ui.storage.save.error"));
  else showAlert(fallback);
}

let importing = false;
async function handleScannedText(text) {
  if (importing) return;
  importing = true;
  let service;
  let failure = "alert.parse.failed";
  try {
    let incoming;
    const migration = isGoogleMigrationUri(text);
    if (isOktaVerifyUri(text)) {
      service = "Okta Verify";
      failure = "alert.okta.failed";
      showActivatingModal(service);
      incoming = [await activateOktaVerify(parseOktaVerifyUri(text))];
    } else if (isDuoUri(text)) {
      service = "Duo Mobile";
      failure = "alert.duo.failed";
      showActivatingModal(service);
      incoming = [await activateDuo(parseDuoUri(text))];
    } else if (migration) {
      failure = "alert.import.failed";
      incoming = parseGoogleMigration(text);
    } else if (text.startsWith("otpauth://")) {
      incoming = [await platform.parseOtpauthUri(text)];
    } else {
      showAlert(t("alert.unsupported.qr"));
      return;
    }

    const added = await appendAccounts(incoming);
    if (!added) {
      showAlert(migration ? t("alert.import.all.exist", incoming.length) : t("ui.duplicate"));
      return;
    }
    goTo("home");
    if (migration) notify(t("alert.import.success", added, incoming.length - added));
  } catch (error) {
    reportStorageError(error, t(failure).trim().replace(/[:：]$/, ""));
  } finally {
    if (service) closeActivatingModal();
    importing = false;
  }
}

function renderForm(shell, isEdit) {
  const acc = isEdit ? accounts.find(a => a.id === editingId) : null;
  const content = shell.querySelector("#main-content");
  const hasCamera = Boolean(navigator.mediaDevices?.getUserMedia);
  const hasScreenCapture = Boolean(navigator.mediaDevices?.getDisplayMedia);
  const customOtp = acc && (acc.account_type === "hotp" || acc.algorithm !== "SHA1" || acc.digits !== 6 || acc.period !== 30);
  content.classList.add("editor-page");

  content.innerHTML = `
<div class="form-header">
  <button class="btn-back" id="btn-back">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
    </svg>
  </button>
  <h2 class="form-title">${isEdit ? t("form.title.edit") : t("form.title.add")}</h2>
</div>

${!isEdit ? `<div class="form-tabs" role="group" aria-label="${t("ui.setup.method")}">
  <button type="button" class="tab-btn active" data-tab="scan" aria-pressed="true" aria-controls="tab-scan">${t("ui.setup.qr")}</button>
  <button type="button" class="tab-btn" data-tab="manual" aria-pressed="false" aria-controls="tab-manual">${t("tab.manual")}</button>
  <button type="button" class="tab-btn" data-tab="url" aria-pressed="false" aria-controls="tab-url">${t("tab.url")}</button>
</div>` : ""}

<div id="tab-scan" class="tab-content qr-setup${isEdit ? " hidden" : ""}">
  <div class="qr-setup-intro">
    <span class="empty-symbol">${icon("qr", 29)}</span>
    <p>${t("ui.setup.qr.detail")}</p>
  </div>
  ${hasCamera ? `<button type="button" class="button-primary" id="btn-scan-qr">${icon("camera", 20)} ${t("btn.scan")}</button>` : ""}
  <button type="button" class="${hasCamera ? "button-secondary" : "button-primary"}" id="btn-upload-image">${icon("image", 20)} ${t("btn.upload.image")}</button>
  <input type="file" id="qr-file-input" accept="image/*" hidden />
  ${hasScreenCapture ? `<button type="button" class="button-secondary" id="btn-scan-screen">${icon("device", 20)} ${t("btn.scan.screen")}</button>` : ""}
</div>

<form id="tab-manual" class="tab-content${isEdit ? "" : " hidden"}" novalidate autocomplete="off">
  <div class="form-group">
    <label for="f-name">${t("label.name")}</label>
    <input type="text" id="f-name" placeholder="user@example.com" value="${esc(acc?.name || "")}" />
  </div>
  <div class="form-group">
    <label for="f-issuer">${t("label.issuer")}</label>
    <div class="issuer-combo">
      <input type="text" id="f-issuer" placeholder="${t("issuer.placeholder")}" value="${esc(acc?.issuer || "")}" />
      <div class="issuer-chips" id="issuer-chips">
        ${["Google","Okta","GitHub","Microsoft","Amazon","Apple","Facebook","Dropbox"].map(name =>
          `<button type="button" class="issuer-chip${(acc?.issuer||"")=== name ? " active":""}" data-issuer="${name}">${name}</button>`
        ).join("")}
      </div>
    </div>
  </div>
  <div class="form-group">
    <label for="f-secret">${t("label.secret")}</label>
    <div class="secret-wrap">
      <input type="password" id="f-secret" placeholder="JBSWY3DPEHPK3PXP" value="${esc(acc?.secret || "")}"
        class="mono" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="secret-hint" />
      <button type="button" class="btn-gen" id="btn-show-secret" title="${t("ui.secret.show")}" aria-label="${t("ui.secret.show")}" aria-pressed="false">${icon("lock", 16)}</button>
    </div>
    <span class="field-hint" id="secret-hint" aria-live="polite"></span>
  </div>
  <details class="advanced-otp" ${customOtp ? "open" : ""}>
    <summary>${t("ui.setup.advanced")} ${icon("chevron", 17)}</summary>
    <div class="advanced-otp-fields">
      <div class="type-toggle" role="group" aria-label="${t("label.type")}">
        <button type="button" class="type-btn${(acc?.account_type || "totp") === "totp" ? " active" : ""}" data-type="totp">${t("type.totp")}</button>
        <button type="button" class="type-btn${acc?.account_type === "hotp" ? " active" : ""}" data-type="hotp">${t("type.hotp")}</button>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label for="f-algo">${t("label.algo")}</label>
          <select id="f-algo">
            <option value="SHA1" ${(acc?.algorithm || "SHA1") === "SHA1" ? "selected" : ""}>${t("algo.default")}</option>
            <option value="SHA256" ${acc?.algorithm === "SHA256" ? "selected" : ""}>SHA256</option>
            <option value="SHA512" ${acc?.algorithm === "SHA512" ? "selected" : ""}>SHA512</option>
          </select>
        </div>
        <div class="form-group">
          <label for="f-digits">${t("label.digits")}</label>
          <select id="f-digits">
            <option value="6" ${(acc?.digits || 6) === 6 ? "selected" : ""}>${t("digits.6")}</option>
            <option value="8" ${acc?.digits === 8 ? "selected" : ""}>${t("digits.8")}</option>
            ${Number.isInteger(acc?.digits) && ![6, 8].includes(acc.digits) ? `<option value="${acc.digits}" selected>${acc.digits}</option>` : ""}
          </select>
        </div>
        <div class="form-group totp-field">
          <label for="f-period">${t("label.period")}</label>
          <select id="f-period">
            <option value="30" ${(acc?.period || 30) === 30 ? "selected" : ""}>30s</option>
            <option value="60" ${acc?.period === 60 ? "selected" : ""}>60s</option>
            ${Number.isSafeInteger(acc?.period) && ![30, 60].includes(acc.period) ? `<option value="${acc.period}" selected>${acc.period}s</option>` : ""}
          </select>
        </div>
        <div class="form-group hotp-field" style="display:none">
          <label for="f-counter">${t("label.counter")}</label>
          <input type="number" id="f-counter" value="${acc?.counter || 0}" min="0" />
        </div>
      </div>
      ${!isEdit ? `<button type="button" class="button-secondary" id="btn-gen-secret">${icon("next", 16)} ${t("gen.secret")}</button>` : ""}
    </div>
  </details>
  <button type="submit" class="btn-submit" id="btn-submit">${isEdit ? t("btn.submit.edit") : t("btn.submit.add")}</button>
</form>

<form id="tab-url" class="tab-content hidden" autocomplete="off">
  <div class="form-group">
    <label for="f-uri">${t("label.uri")}</label>
    <textarea id="f-uri" placeholder="${t("uri.placeholder")}" rows="4" autocapitalize="none" spellcheck="false" required></textarea>
    <span class="field-hint">${t("uri.hint")}</span>
  </div>
  <button type="submit" class="btn-submit" id="btn-import-uri">${t("btn.import")}</button>
</form>
`;

  content.querySelector("#btn-back")?.addEventListener("click", () => goTo("home"));

  // Tabs
  content.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      content.querySelectorAll(".tab-btn").forEach((button) => {
        button.classList.toggle("active", button === btn);
        button.setAttribute("aria-pressed", String(button === btn));
      });
      content.querySelectorAll(".tab-content").forEach(t => t.classList.add("hidden"));
      content.querySelector(`#tab-${btn.dataset.tab}`)?.classList.remove("hidden");
    });
  });

  // Issuer chips
  const issuerInput = content.querySelector("#f-issuer");
  content.querySelectorAll(".issuer-chip").forEach(chip => {
    chip.addEventListener("click", () => {
      content.querySelectorAll(".issuer-chip").forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      issuerInput.value = chip.dataset.issuer;
    });
  });
  issuerInput?.addEventListener("input", () => {
    content.querySelectorAll(".issuer-chip").forEach(c =>
      c.classList.toggle("active", c.dataset.issuer === issuerInput.value)
    );
  });

  // Type toggle (TOTP/HOTP)
  let selectedType = acc?.account_type || "totp";
  function updateTypeFields() {
    content.querySelectorAll(".type-btn").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.type === selectedType));
    });
    content.querySelectorAll(".totp-field").forEach(el => el.style.display = selectedType === "totp" ? "" : "none");
    content.querySelectorAll(".hotp-field").forEach(el => el.style.display = selectedType === "hotp" ? "" : "none");
  }
  content.querySelectorAll(".type-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      content.querySelectorAll(".type-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      selectedType = btn.dataset.type;
      updateTypeFields();
    });
  });
  updateTypeFields();

  // Secret validation
  const secretInput = content.querySelector("#f-secret");
  const secretHint = content.querySelector("#secret-hint");
  content.querySelector("#btn-show-secret").addEventListener("click", (event) => {
    const button = event.currentTarget;
    const reveal = secretInput.type === "password";
    secretInput.type = reveal ? "text" : "password";
    button.setAttribute("aria-pressed", String(reveal));
    const label = t(reveal ? "ui.secret.hide" : "ui.secret.show");
    button.setAttribute("aria-label", label);
    button.title = label;
  });
  secretInput?.addEventListener("input", async () => {
    const val = secretInput.value.trim();
    if (!val) { secretHint.textContent = ""; secretHint.className = "field-hint"; return; }
    const valid = await platform.validateSecret(val);
    secretHint.textContent = valid ? t("secret.valid") : t("secret.invalid");
    secretHint.className = "field-hint " + (valid ? "hint-ok" : "hint-err");
  });

  // Generate secret
  content.querySelector("#btn-gen-secret")?.addEventListener("click", async () => {
    const newSecret = await platform.generateNewSecret();
    content.querySelector("#f-secret").value = newSecret;
    secretHint.textContent = t("secret.generated");
    secretHint.className = "field-hint hint-ok";
  });

  // Submit manual form
  content.querySelector("#tab-manual")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = content.querySelector("#btn-submit");
    if (button.disabled) return;
    const name = content.querySelector("#f-name").value.trim();
    const secret = content.querySelector("#f-secret").value.trim().toUpperCase().replace(/[\s=]/g, "");
    if (!name || !secret) { showAlert(t("alert.name.secret.required")); return; }
    const counter = selectedType === "hotp" ? Number(content.querySelector("#f-counter").value || "0") : 0;
    if (!Number.isSafeInteger(counter) || counter < 0) { showAlert(t("ui.invalid.counter")); return; }

    const account = {
      id: isEdit ? acc?.id : crypto.randomUUID(),
      name,
      issuer: content.querySelector("#f-issuer").value.trim(),
      secret,
      algorithm: content.querySelector("#f-algo").value,
      digits: parseInt(content.querySelector("#f-digits").value),
      period: parseInt(content.querySelector("#f-period").value),
      account_type: selectedType,
      counter,
    };

    button.disabled = true;
    try {
      if (!await platform.validateSecret(secret)) { showAlert(t("alert.invalid.secret")); return; }
      if (isEdit) {
        const changedFields = Object.entries(account).filter(([field, value]) => field !== "id" && value !== acc?.[field]);
        let notice;
        await updateAccountState((state) => {
          const current = state.accounts.find((entry) => entry.id === account.id);
          if (!current) {
            notice = "ui.account.missing";
            return state;
          }
          if (changedFields.some(([field, value]) => current[field] !== acc[field] && current[field] !== value)) {
            notice = "ui.account.changed";
            return state;
          }
          if (!changedFields.length) return state;
          const next = { ...current, ...Object.fromEntries(changedFields) };
          return { ...state, accounts: state.accounts.map((entry) => entry === current ? next : entry) };
        });
        if (notice) {
          showAlert(t(notice));
          if (notice === "ui.account.changed") return;
        }
      } else if (!await appendAccounts([account])) {
        showAlert(t("ui.duplicate"));
        return;
      }
      if (content.isConnected) {
        homePreferences.favorites = false;
        homePreferences.query = "";
        goTo("home");
      }
    } catch (error) {
      reportStorageError(error, t("ui.storage.save.error"));
    } finally {
      button.disabled = false;
    }
  });

  // QR scan (camera)
  content.querySelector("#btn-scan-qr")?.addEventListener("click", () => showScannerModal());

  // QR scan (image upload)
  const fileInput = content.querySelector("#qr-file-input");
  content.querySelector("#btn-upload-image")?.addEventListener("click", () => fileInput?.click());
  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    fileInput.value = "";
    try {
      const text = await platform.scanFromImage(file);
      await handleScannedText(text);
    } catch (e) {
      showAlert(t("alert.no.qr.found"));
    }
  });

  // QR scan (screen capture)
  content.querySelector("#btn-scan-screen")?.addEventListener("click", async () => {
    try {
      const text = await platform.scanFromScreen();
      await handleScannedText(text);
    } catch (e) {
      if (e.name === "NotAllowedError") return; // user cancelled
      showAlert(t("alert.no.qr.screen"));
    }
  });

  content.querySelector("#tab-url")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const uri = content.querySelector("#f-uri").value.trim();
    if (!uri) return;
    const button = content.querySelector("#btn-import-uri");
    if (button.disabled) return;
    button.disabled = true;
    try {
      await handleScannedText(uri);
    } finally {
      button.disabled = false;
    }
  });
}

// ── QR Modals ─────────────────────────────────────────────────────────────
function showActivatingModal(service) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.id = "activating-modal";
  overlay.innerHTML = `
<div class="modal" style="text-align:center">
  <div class="modal-header">
    <span class="modal-title">${esc(service)} ${t("activating")}</span>
  </div>
  <div style="padding:24px 0">
    <div class="spinner"></div>
    <p style="margin-top:14px;color:var(--text2);font-size:12px">${t("activating.message")}</p>
  </div>
</div>`;
  document.body.appendChild(overlay);
}

function closeActivatingModal() {
  document.querySelector("#activating-modal")?.remove();
}

function showScannerModal() {
  const controller = new AbortController();
  const dialog = openDialog(t("modal.scan.title"), `
    <div id="qr-reader"></div>
    <p class="modal-hint" id="scanner-status" role="status">${t("ui.camera.starting")}</p>`);
  const finish = (text) => {
    dialog.close();
    handleScannedText(text);
  };
  dialog.addEventListener("close", () => {
    controller.abort();
    platform.stopScanner();
  }, { once: true });
  platform.startScanner("qr-reader", {
    onSuccess: finish,
    onOkta: finish,
    onDuo: finish,
    onGoogleMigration: finish,
    onUnsupported: () => { dialog.close(); showAlert(t("alert.unsupported.qr")); },
  }, controller.signal).then(() => {
    if (dialog.open) dialog.querySelector("#scanner-status").textContent = t("modal.scan.hint");
  }).catch((error) => {
    if (!dialog.open) return;
    dialog.close();
    const denied = /NotAllowedError|Permission/i.test(String(error));
    showAlert(denied ? t("alert.camera.denied") : t("ui.camera.failed"));
  });
}

async function showQrModal(account) {
  try {
    const dataUrl = await platform.generateQrDataUrl(account);
    if (vaultLocked || view !== "home") return;
    openDialog(t("modal.export.qr"), `
      <img class="qr-image" src="${dataUrl}" alt="${t("modal.export.qr")}" />
      <div class="qr-info">
        <span class="qr-issuer">${esc(account.issuer || t("unknown.service"))}</span>
        <span class="qr-name">${esc(account.name)}</span>
      </div>`);
  } catch {
    showAlert(t("alert.qr.failed").trim().replace(/[:：]$/, ""));
  }
}

function showMigrationExportModal() {
  const candidates = [...accounts];
  if (!candidates.length) return;
  const dialog = openDialog(t("modal.export.select"), `
    <form id="migration-selection" class="export-select-modal">
      <div class="export-select-toolbar">
        <button type="button" class="button-secondary" id="btn-toggle-all">${t("export.deselect.all")}</button>
        <span class="export-count" role="status"></span>
      </div>
      <div class="export-select-list">
        ${candidates.map((account) => {
          const name = account.issuer || account.name || t("unknown.service");
          return `<label class="export-select-item checked">
            <input type="checkbox" value="${esc(account.id)}" checked />
            <span class="avatar-sm" style="background:${stringToColor(name)}">${getProviderIcon(account.issuer) || esc(Array.from(name).slice(0, 2).join("").toUpperCase())}</span>
            <span class="export-item-info">
              <span class="export-item-issuer">${esc(name)}</span>
              <span class="export-item-name">${esc(account.name)}</span>
            </span>
          </label>`;
        }).join("")}
      </div>
      <p class="backup-status export-error" role="status" data-tone="error"></p>
      <button class="button-primary export-confirm" type="submit">${t("export.confirm")}</button>
    </form>`);
  const checkboxes = [...dialog.querySelectorAll('input[type="checkbox"]')];
  const form = dialog.querySelector("form");
  const toggle = form.querySelector("#btn-toggle-all");
  const button = form.querySelector('[type="submit"]');
  const count = form.querySelector(".export-count");

  function updateSelection() {
    const selected = checkboxes.filter((checkbox) => checkbox.checked).length;
    checkboxes.forEach((checkbox) => checkbox.closest("label").classList.toggle("checked", checkbox.checked));
    toggle.textContent = t(selected === candidates.length ? "export.deselect.all" : "export.select.all");
    count.textContent = t("export.selected.count", selected);
    button.disabled = !selected;
  }
  toggle.addEventListener("click", () => {
    const all = !checkboxes.every((checkbox) => checkbox.checked);
    checkboxes.forEach((checkbox) => { checkbox.checked = all; });
    updateSelection();
  });
  form.addEventListener("change", updateSelection);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    toggle.disabled = true;
    checkboxes.forEach((checkbox) => { checkbox.disabled = true; });
    const selected = new Set(checkboxes.filter((checkbox) => checkbox.checked).map((checkbox) => checkbox.value));
    const selectedAccounts = candidates.filter((account) => selected.has(account.id));
    try {
      const qrUrls = await platform.generateMigrationQrDataUrls(selectedAccounts);
      if (dialog.open) renderMigrationQrPages(dialog, form, qrUrls, selectedAccounts.length);
    } catch {
      form.querySelector(".export-error").textContent = t("alert.export.failed").trim().replace(/[:：]$/, "");
      button.disabled = toggle.disabled = false;
      checkboxes.forEach((checkbox) => { checkbox.disabled = false; });
    }
  });
  updateSelection();
}

function renderMigrationQrPages(dialog, form, urls, accountCount) {
  const title = t("modal.export.migration");
  dialog.setAttribute("aria-label", title);
  dialog.querySelector("h2").textContent = title;
  const pager = document.createElement("div");
  pager.innerHTML = `
    <img class="qr-image" alt="${title}" />
    <div class="migration-pager" ${urls.length <= 1 ? "hidden" : ""}>
      <button class="btn-page" type="button" data-direction="-1" aria-label="${t("ui.previous")}">&lsaquo;</button>
      <span class="page-info" role="status"></span>
      <button class="btn-page" type="button" data-direction="1" aria-label="${t("ui.next")}">&rsaquo;</button>
    </div>
    <p class="modal-hint">${t("modal.migration.hint", urls.length)}</p>
    <p class="modal-hint">${t("modal.migration.count", accountCount)}</p>`;
  form.replaceWith(pager);
  const image = pager.querySelector("img");
  const previous = pager.querySelector('[data-direction="-1"]');
  const next = pager.querySelector('[data-direction="1"]');
  let index = 0;
  function showPage() {
    image.src = urls[index];
    previous.disabled = index === 0;
    next.disabled = index === urls.length - 1;
    pager.querySelector(".page-info").textContent = `${index + 1} / ${urls.length}`;
  }
  previous.addEventListener("click", () => { index--; showPage(); });
  next.addEventListener("click", () => { index++; showPage(); });
  showPage();
  (next.disabled ? dialog.querySelector("[data-close-dialog]") : next).focus();
}

async function refreshHotpCode(account) {
  try {
    await updateAccountState((state) => {
      const current = state.accounts.find((entry) => entry.id === account.id);
      if (!current || current.account_type !== "hotp") return state;
      const counter = (current.counter || 0) + 1;
      if (!Number.isSafeInteger(counter)) throw new RangeError("HOTP counter overflow");
      return {
        ...state,
        accounts: state.accounts.map((entry) => entry === current ? { ...current, counter } : entry),
      };
    });
  } catch (error) {
    reportStorageError(error, t("ui.invalid.counter"));
  }
}

async function copyCode(account) {
  const current = accounts.find((entry) => entry.id === account.id);
  if (!current) return false;
  const pending = current.account_type === "hotp" ? platform.generateHotp(current) : platform.generateTotp(current);
  const code = pending.then((result) => result.code);
  try {
    await platform.copyText(code);
    notify(t("ui.copied"));
    return true;
  } catch {
    const generated = await code.then(() => true, () => false);
    notify(t(generated ? "ui.copy.failed" : "ui.invalid.otp"), "error");
    return false;
  }
}

async function toggleFavorite(account) {
  try {
    await updateAccountState((state) => {
      const current = state.accounts.find((entry) => entry.id === account.id);
      if (!current) return state;
      return {
        ...state,
        accounts: state.accounts.map((entry) => entry === current ? { ...current, favorite: !current.favorite } : entry),
      };
    });
  } catch (error) {
    reportStorageError(error, t("ui.storage.save.error"));
  }
}

async function deleteAccount(account) {
  if (!await showConfirm(t("ui.delete.account", account.issuer || account.name || t("unknown.service")))) return;
  try {
    await updateAccountState((state) => ({ ...state, accounts: state.accounts.filter((entry) => entry.id !== account.id) }));
  } catch (error) {
    reportStorageError(error, t("ui.storage.save.error"));
  }
}

function showAlert(message) {
  const dialog = openDialog(t("app.name"), `
    <p class="dialog-message">${esc(String(message))}</p>
    <form method="dialog" class="dialog-actions">
      <button class="button-primary" autofocus>${t("ui.ok")}</button>
    </form>`);
  return dialog;
}

function showConfirm(message) {
  return new Promise((resolve) => {
    const dialog = openDialog(t("app.name"), `
      <p class="dialog-message">${esc(String(message))}</p>
      <form method="dialog" class="dialog-actions">
        <button class="button-secondary" value="cancel" autofocus>${t("ui.cancel")}</button>
        <button class="button-primary" value="ok">${t("ui.ok")}</button>
      </form>`);
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true });
  });
}

function stringToColor(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) hash = str.charCodeAt(i) + ((hash << 5) - hash);
  const colors = ["#6366f1","#8b5cf6","#ec4899","#14b8a6","#f59e0b","#3b82f6","#10b981","#ef4444"];
  return colors[Math.abs(hash) % colors.length];
}

function getProviderIcon(issuer) {
  const name = (issuer || "").toLowerCase();
  if (name.includes("google")) return `<svg width="20" height="20" viewBox="0 0 24 24"><path fill="#fff" d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z"/></svg>`;
  if (name.includes("okta")) return `<svg width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" fill="#fff"/><path fill="#fff" d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm0 18c-3.314 0-6-2.686-6-6s2.686-6 6-6 6 2.686 6 6-2.686 6-6 6z"/></svg>`;
  if (name.includes("github")) return `<svg width="20" height="20" viewBox="0 0 24 24" fill="#fff"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>`;
  if (name.includes("microsoft") || name.includes("azure")) return `<svg width="20" height="20" viewBox="0 0 24 24" fill="#fff"><path d="M11.4 24H0V12.6h11.4V24zM24 24H12.6V12.6H24V24zM11.4 11.4H0V0h11.4v11.4zm12.6 0H12.6V0H24v11.4z"/></svg>`;
  if (name.includes("duo")) return `<svg width="20" height="20" viewBox="0 0 24 24" fill="#fff"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 14H8V8h3c2.76 0 5 2.24 5 4s-2.24 4-5 4z"/></svg>`;
  return null;
}

// ── Passkey Views ───────────────────────────────────────────────────────────

function renderPasskeys(shell) {
  const content = shell.querySelector("#main-content");
  let passkeys;
  try {
    passkeys = getPasskeys();
    if (!Array.isArray(passkeys)) throw new TypeError("Invalid passkey storage");
  } catch {
    content.innerHTML = `<div class="empty account-empty" role="alert">${t("ui.passkeys.load-error")}</div>`;
    return;
  }
  content.innerHTML = `
    <header class="page-heading passkeys-heading">
      <h1 tabindex="-1">${t("ui.passkeys")}</h1>
      <div class="backup-actions">
        ${isPushSupported() ? `<button class="icon-button export-button" id="btn-push-settings"
          aria-label="${t("push.settings")}" title="${t("push.settings")}">${icon("bell", 18)}</button>` : ""}
        ${passkeys.length ? `<button type="button" class="button-primary" data-pk-action="add">${icon("plus", 18)} ${t("passkey.add.btn")}</button>` : ""}
      </div>
    </header>
    <div class="accounts-list otp-grid">
      ${passkeys.length ? passkeys.map((passkey) => {
        const name = esc(passkey.rpName || passkey.rpId);
        const username = esc(passkey.userName);
        return `<article class="account-card otp-card passkey-card" data-pk-id="${esc(passkey.id)}">
          <div class="otp-card-header">
            <span class="panel-icon">${icon("key", 19)}</span>
            <div class="otp-identity"><h2 title="${name}">${name}</h2><p title="${username}">${username}</p></div>
            <button class="icon-button danger-action" type="button" data-pk-action="delete"
              title="${t("delete")}" aria-label="${t("delete")}">${icon("trash", 17)}</button>
          </div>
          <div class="passkey-footer">
            <time datetime="${esc(passkey.createdAt)}">${new Date(passkey.createdAt).toLocaleDateString(getLang() === "zh" ? "zh-CN" : "en-US")}</time>
            <button class="button-secondary" type="button" data-pk-action="sign">${icon("check", 15)} ${t("sign.verify")}</button>
          </div>
        </article>`;
      }).join("") : `
        <div class="empty account-empty">
          <div class="empty-symbol">${icon("key", 28)}</div>
          <h2>${t("passkey.empty.title")}</h2>
          <p>${t("ui.passkeys.empty.detail")}</p>
          <button type="button" class="button-primary" data-pk-action="add">${icon("plus", 17)} ${t("passkey.add.btn")}</button>
        </div>`}
    </div>`;
  content.querySelector("#btn-push-settings")?.addEventListener("click", () => goTo("push-settings"));
  content.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-pk-action]");
    if (!button) return;
    const action = button.dataset.pkAction;
    const id = button.closest("[data-pk-id]")?.dataset.pkId;
    if (action === "add") {
      if (hasMasterPassword()) goTo("add-passkey");
      else showSetMasterPasswordModal(() => goTo("add-passkey"));
    } else if (action === "sign") {
      showSignChallengeModal(id);
    } else if (action === "delete" && await showConfirm(t("confirm.delete.passkey"))) {
      try {
        deletePasskey(id);
        if (content.isConnected) render();
      } catch {
        showAlert(t("ui.storage.save.error"));
      }
    }
  });
}

function renderAddPasskey(shell) {
  const content = shell.querySelector("#main-content");
  content.classList.add("editor-page");

  content.innerHTML = `
<div class="form-header">
  <button class="btn-back" id="btn-back">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
    </svg>
  </button>
  <h2 class="form-title">${t("passkey.add.title")}</h2>
</div>
<form class="tab-content" id="add-passkey-form" novalidate>
  <div class="form-group">
    <label for="pk-rpid">${t("label.rpid")}</label>
    <input type="text" id="pk-rpid" placeholder="example.com" />
  </div>
  <div class="form-group">
    <label for="pk-rpname">${t("label.rpname")}</label>
    <input type="text" id="pk-rpname" placeholder="Example Service" />
  </div>
  <div class="form-group">
    <label for="pk-user">${t("label.username")}</label>
    <input type="text" id="pk-user" placeholder="user@example.com" />
  </div>
  <div class="form-group">
    <label for="pk-displayname">${t("label.displayname")}</label>
    <input type="text" id="pk-displayname" placeholder="${t("displayname.placeholder")}" />
  </div>
  <button type="submit" class="btn-submit" id="btn-create-passkey">${t("btn.create.passkey")}</button>
</form>`;

  content.querySelector("#btn-back")?.addEventListener("click", () => {
    view = "passkeys";
    render();
  });

  content.querySelector("#add-passkey-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const rpId = content.querySelector("#pk-rpid").value.trim();
    const rpName = content.querySelector("#pk-rpname").value.trim() || rpId;
    const userName = content.querySelector("#pk-user").value.trim();
    const userDisplayName = content.querySelector("#pk-displayname").value.trim() || userName;

    if (!rpId || !userName) {
      showAlert(t("alert.rpid.username.required"));
      return;
    }

    showUnlockModal(async (password) => {
      try {
        await createPasskey(password, { rpId, rpName, userName, userDisplayName });
        view = "passkeys";
        render();
      } catch (e) {
        showAlert(t("alert.create.failed") + e.message);
      }
    });
  });
}

function showSetMasterPasswordModal(onSuccess) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
<div class="modal">
  <div class="modal-header">
    <span class="modal-title">${t("modal.set.master")}</span>
    <button class="modal-close" id="modal-close">✕</button>
  </div>
  <p style="font-size:12px;color:var(--text2)">${t("master.pw.hint")}</p>
  <div class="form-group">
    <label>${t("label.master.pw")}</label>
    <input type="password" id="mp-password" placeholder="${t("master.pw.placeholder")}" />
  </div>
  <div class="form-group">
    <label>${t("label.confirm.pw")}</label>
    <input type="password" id="mp-confirm" placeholder="${t("confirm.pw.placeholder")}" />
  </div>
  <span class="field-hint hint-err" id="mp-error" style="display:none"></span>
  <button class="btn-submit" id="mp-submit">${t("btn.set.pw")}</button>
</div>`;
  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });
  overlay.querySelector("#modal-close").addEventListener("click", () => overlay.remove());
  overlay.querySelector("#mp-submit").addEventListener("click", async () => {
    const pw = overlay.querySelector("#mp-password").value;
    const confirm = overlay.querySelector("#mp-confirm").value;
    const errEl = overlay.querySelector("#mp-error");
    if (pw.length < 4) {
      errEl.textContent = t("err.pw.min.length");
      errEl.style.display = "";
      return;
    }
    if (pw !== confirm) {
      errEl.textContent = t("err.pw.mismatch");
      errEl.style.display = "";
      return;
    }
    await setMasterPassword(pw);
    overlay.remove();
    if (onSuccess) onSuccess();
  });
}

function showUnlockModal(onUnlock) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
<div class="modal">
  <div class="modal-header">
    <span class="modal-title">${t("modal.enter.master")}</span>
    <button class="modal-close" id="modal-close">✕</button>
  </div>
  <div class="form-group">
    <label>${t("label.master.pw")}</label>
    <input type="password" id="unlock-pw" placeholder="${t("master.pw.placeholder")}" />
  </div>
  <span class="field-hint hint-err" id="unlock-error" style="display:none"></span>
  <button class="btn-submit" id="unlock-submit">${t("btn.unlock")}</button>
</div>`;
  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });
  overlay.querySelector("#modal-close").addEventListener("click", () => overlay.remove());
  overlay.querySelector("#unlock-submit").addEventListener("click", async () => {
    const pw = overlay.querySelector("#unlock-pw").value;
    const errEl = overlay.querySelector("#unlock-error");
    const valid = await verifyMasterPassword(pw);
    if (!valid) {
      errEl.textContent = t("err.pw.wrong");
      errEl.style.display = "";
      return;
    }
    overlay.remove();
    if (onUnlock) onUnlock(pw);
  });
}

function showSignChallengeModal(passkeyId) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
<div class="modal">
  <div class="modal-header">
    <span class="modal-title">${t("modal.sign.title")}</span>
    <button class="modal-close" id="modal-close">✕</button>
  </div>
  <div class="form-group">
    <label>${t("label.challenge")}</label>
    <textarea id="sign-challenge" rows="3" placeholder="${t("challenge.placeholder")}"></textarea>
  </div>
  <div class="form-group">
    <label>${t("label.master.pw")}</label>
    <input type="password" id="sign-pw" placeholder="${t("master.pw.placeholder")}" />
  </div>
  <span class="field-hint hint-err" id="sign-error" style="display:none"></span>
  <button class="btn-submit" id="sign-submit">${t("btn.sign")}</button>
  <div id="sign-result" style="display:none;margin-top:12px">
    <label>${t("label.sign.result")}</label>
    <textarea id="sign-output" rows="3" class="mono" readonly></textarea>
  </div>
</div>`;
  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });
  overlay.querySelector("#modal-close").addEventListener("click", () => overlay.remove());
  overlay.querySelector("#sign-submit").addEventListener("click", async () => {
    const challengeB64 = overlay.querySelector("#sign-challenge").value.trim();
    const pw = overlay.querySelector("#sign-pw").value;
    const errEl = overlay.querySelector("#sign-error");

    if (!challengeB64) { errEl.textContent = t("err.enter.challenge"); errEl.style.display = ""; return; }

    try {
      const challengeBytes = Uint8Array.from(atob(challengeB64), c => c.charCodeAt(0));
      const result = await signChallenge(pw, passkeyId, challengeBytes);
      overlay.querySelector("#sign-result").style.display = "";
      overlay.querySelector("#sign-output").value = result.signature;
    } catch (e) {
      errEl.textContent = e.message;
      errEl.style.display = "";
    }
  });
}

// ── Push Settings View ──────────────────────────────────────────────────────

async function renderPushSettings(shell) {
  const content = shell.querySelector("#main-content");
  const supported = isPushSupported();
  const permission = getPushPermission();
  const subscription = await getCurrentSubscription();
  const config = getPushConfig();

  content.innerHTML = `
<div class="form-header">
  <button class="btn-back" id="btn-back">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
    </svg>
  </button>
  <h2 class="form-title">${t("push.title")}</h2>
</div>
<div class="tab-content">
  <div class="push-status">
    <div class="push-status-row">
      <span class="push-label">${t("push.browser.support")}</span>
      <span class="push-value ${supported ? "hint-ok" : "hint-err"}">${supported ? t("push.supported") : t("push.not.supported")}</span>
    </div>
    <div class="push-status-row">
      <span class="push-label">${t("push.permission")}</span>
      <span class="push-value ${permission === "granted" ? "hint-ok" : permission === "denied" ? "hint-err" : ""}">${permission === "granted" ? t("push.granted") : permission === "denied" ? t("push.denied") : t("push.default")}</span>
    </div>
    <div class="push-status-row">
      <span class="push-label">${t("push.subscription")}</span>
      <span class="push-value ${subscription ? "hint-ok" : ""}">${subscription ? t("push.subscribed") : t("push.not.subscribed")}</span>
    </div>
  </div>

  ${!supported ? `<p class="field-hint hint-err" style="margin-top:12px">${t("push.not.supported.msg")}</p>` : `
  ${!subscription ? `
  <div class="form-group" style="margin-top:12px">
    <label>${t("push.vapid.label")}</label>
    <input type="text" id="push-vapid" placeholder="${t("push.vapid.placeholder")}" value="${esc(config.vapidKey || "")}" class="mono" />
    <span class="field-hint">${t("push.vapid.hint")}</span>
  </div>
  <button class="btn-submit" id="btn-subscribe">${t("push.enable")}</button>
  ` : `
  <div class="form-group" style="margin-top:12px">
    <label>${t("push.endpoint")}</label>
    <textarea rows="2" class="mono" readonly style="font-size:10px">${esc(subscription.endpoint)}</textarea>
  </div>
  <button class="btn-submit" id="btn-unsubscribe" style="background:var(--danger)">${t("push.unsubscribe")}</button>
  `}
  `}

  <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border)">
    <p class="field-hint" style="margin-bottom:8px">${t("push.test.label")}</p>
    <button class="btn-scan" id="btn-test-push">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>
      </svg>
      ${t("push.test.btn")}
    </button>
  </div>
</div>`;

  content.querySelector("#btn-back")?.addEventListener("click", () => {
    view = "passkeys";
    render();
  });

  content.querySelector("#btn-subscribe")?.addEventListener("click", async () => {
    const vapidKey = content.querySelector("#push-vapid")?.value.trim();
    if (!vapidKey) { showAlert(t("alert.enter.vapid")); return; }
    try {
      saveVapidKey(vapidKey);
      await subscribePush(vapidKey);
      render();
    } catch (e) {
      showAlert(t("alert.subscribe.failed") + e.message);
    }
  });

  content.querySelector("#btn-unsubscribe")?.addEventListener("click", async () => {
    try {
      await unsubscribePush();
      render();
    } catch (e) {
      showAlert(t("alert.unsubscribe.failed") + e.message);
    }
  });

  content.querySelector("#btn-test-push")?.addEventListener("click", () => {
    if (!("Notification" in window) || Notification.permission !== "granted") {
      showAlert(t("alert.grant.permission"));
      return;
    }
    new Notification(t("app.name"), {
      body: t("push.test.body"),
      icon: `${import.meta.env.BASE_URL}icons/icon-192.png`,
    });
  });
}

function showPushApprovalModal(data) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
<div class="modal">
  <div class="modal-header">
    <span class="modal-title">${t("push.auth.request")}</span>
    <button class="modal-close" id="modal-close">✕</button>
  </div>
  <div style="text-align:center;padding:16px 0">
    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.5">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>
    </svg>
    <p style="margin-top:12px;font-size:13px;font-weight:600">${esc(data.title || t("push.auth.request"))}</p>
    <p style="margin-top:4px;font-size:12px;color:var(--text2)">${esc(data.body || t("push.new.login"))}</p>
    ${data.source ? `<p style="margin-top:4px;font-size:11px;color:var(--text2)">${t("push.source")}${esc(data.source)}</p>` : ""}
    <p style="margin-top:4px;font-size:10px;color:var(--text2)">${new Date().toLocaleTimeString()}</p>
  </div>
  <div style="display:flex;gap:8px">
    <button class="btn-submit" id="btn-deny" style="flex:1;background:var(--danger)">${t("push.deny")}</button>
    <button class="btn-submit" id="btn-approve" style="flex:1">${t("push.approve")}</button>
  </div>
</div>`;
  document.body.appendChild(overlay);

  overlay.querySelector("#modal-close").addEventListener("click", () => overlay.remove());

  overlay.querySelector("#btn-approve").addEventListener("click", async () => {
    if (data.responseUrl && data.requestId) {
      try { await respondToPush(data.responseUrl, data.requestId, "approve"); } catch {}
    }
    overlay.remove();
  });

  overlay.querySelector("#btn-deny").addEventListener("click", async () => {
    if (data.responseUrl && data.requestId) {
      try { await respondToPush(data.responseUrl, data.requestId, "deny"); } catch {}
    }
    overlay.remove();
  });
}

// ── Boot ───────────────────────────────────────────────────────────────────
(async () => {
  const theme = savedTheme();
  setTheme(theme === "light" || theme === "dark" ? theme : colorScheme.matches ? "light" : "dark");
  colorScheme.addEventListener("change", (event) => {
    if (!savedTheme()) setTheme(event.matches ? "light" : "dark");
  });
  try {
    const savedLayout = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (LAYOUT_OPTIONS.some(([value]) => value === savedLayout)) layoutPreference = savedLayout;
  } catch {}
  compactViewport.addEventListener("change", applyLayout);
  initLang();
  document.title = t("app.name");
  await loadAccounts();

  platform.onAccountDataChange(async () => {
    const previous = accountState;
    const protectedBefore = platform.accountStore.isProtected();
    try {
      const state = await platform.accountStore.load();
      if (accountState !== previous) return;
      applyAccountState(state);
      if (!previous || platform.accountStore.isProtected() !== protectedBefore) render();
    } catch (error) {
      if (error instanceof VaultError && error.reason === "locked") {
        if (vaultLocked) return;
        enterVaultLock();
        render();
      } else {
        notify(t("ui.storage.error"), "error");
      }
    }
  });
  setInterval(() => activePanel?.tick?.(), 250);
  const checkIdle = () => {
    if (Date.now() - lastInteraction >= IDLE_TIMEOUT) lockVault();
  };
  setInterval(checkIdle, 1000);
  const recordInteraction = () => {
    checkIdle();
    lastInteraction = Date.now();
  };
  document.addEventListener("pointerdown", recordInteraction, { capture: true, passive: true });
  document.addEventListener("keydown", recordInteraction, true);
  document.addEventListener("visibilitychange", () => {
    checkIdle();
    activePanel?.tick?.();
  });
  registerOfflineShell();

  // Listen for push notification actions from Service Worker
  onPushAction((msg) => {
    if (msg.action === "approve" || msg.action === "deny") {
      // Auto-respond if action button was clicked in notification
      if (msg.data?.responseUrl && msg.data?.requestId) {
        respondToPush(msg.data.responseUrl, msg.data.requestId, msg.action).catch(() => {});
      }
    } else {
      // Notification body clicked — show approval modal
      showPushApprovalModal(msg.data || {});
    }
  });
})();
