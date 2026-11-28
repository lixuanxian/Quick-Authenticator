import { AccountStoreError } from "./account-store.js";
import { BackupError, canCreateBackup, decryptBackup, encryptBackup, MAX_BACKUP_SIZE, mergeRestoredAccounts } from "./backup.js";
import { createGist, parseGistId, syncGist } from "./gist-sync.js";
import { getLang, t } from "./i18n.js";
import { esc, icon, openDialog } from "./ui.js";

const TOKEN_HELP = "https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens";

function saveAndroidBackup(name, content) {
  const bridge = window.AndroidBridge;
  if (!bridge?.saveEncryptedBackup) return Promise.resolve("error");
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    const complete = (result) => {
      clearTimeout(timeout);
      window.removeEventListener("quick-auth-backup-saved", receive);
      resolve(result);
    };
    const receive = (event) => {
      if (event.detail?.id === id) complete(event.detail.status);
    };
    const timeout = setTimeout(() => complete("error"), 5 * 60 * 1000);
    window.addEventListener("quick-auth-backup-saved", receive);
    try { bridge.saveEncryptedBackup(id, name, content); } catch { complete("error"); }
  });
}

function errorMessage(error) {
  if (error instanceof AccountStoreError) return t("ui.storage.save.error");
  if (!(error instanceof BackupError)) return t("backup.error.generic");
  if (error.code === "github-http") {
    return [401, 403, 404, 429].includes(error.status)
      ? t(`backup.error.github-${error.status}`)
      : t("backup.error.github-http", error.status);
  }
  return t(error.code.includes(".") ? `backup.${error.code}` : `backup.error.${error.code}`);
}

function setStatus(element, message, tone = "") {
  element.dataset.tone = tone;
  element.textContent = message;
}

function passwordField(id, label = "backup.password", autocomplete = "off") {
  return `<label class="backup-field" for="${id}">
    <span>${t(label)}</span>
    <input id="${id}" type="password" autocomplete="${autocomplete}" spellcheck="false" maxlength="1024" />
  </label>`;
}

function describeAccount(account) {
  if (!account) return esc(t("backup.conflicts.deleted"));
  const title = [account.issuer, account.name].filter(Boolean).join(" / ") || t("unknown.service");
  return esc(t("backup.conflicts.details", title, account.account_type, account.counter, account.favorite)) +
    `<small>${account.algorithm} · ${account.digits} ${t("backup.conflicts.digits")}${account.account_type === "totp" ? ` · ${account.period}s` : ""}</small>`;
}

function resolveConflicts(conflicts) {
  return new Promise((resolve) => {
    const dialog = openDialog(t("backup.conflicts.title"), `
      <p class="secondary-text">${t("backup.conflicts.detail")}</p>
      <form id="conflict-form">
        <div class="conflict-list">
          ${conflicts.map(({ local, remote }, i) => `
            <fieldset class="conflict-entry">
              <legend>${esc((local || remote).issuer || (local || remote).name || t("unknown.service"))}</legend>
              ${local && remote && local.secret !== remote.secret ? `<p class="secondary-text">${t("backup.conflicts.key-changed")}</p>` : ""}
              <label><input type="radio" name="account-${i}" value="local" required />
                <span><strong>${t("backup.conflicts.local")}</strong>${describeAccount(local)}</span>
              </label>
              <label><input type="radio" name="account-${i}" value="remote" required />
                <span><strong>${t("backup.conflicts.remote")}</strong>${describeAccount(remote)}</span>
              </label>
            </fieldset>`).join("")}
        </div>
        <div class="dialog-actions">
          <button type="button" class="button-secondary" data-conflict-cancel>${t("ui.cancel")}</button>
          <button class="button-primary" type="submit">${t("backup.conflicts.resolve")}</button>
        </div>
      </form>`);
    let result = null;
    dialog.querySelector("[data-conflict-cancel]").addEventListener("click", () => dialog.close());
    dialog.querySelector("form").addEventListener("submit", (event) => {
      event.preventDefault();
      const choices = new FormData(event.target);
      result = new Map(conflicts.map(({ key }, i) => [key, choices.get(`account-${i}`)]));
      dialog.close();
    });
    dialog.addEventListener("close", () => resolve(result), { once: true });
  });
}

export function renderBackup(content, { platform, getState, updateState, confirm, configureVault, exportMigration }) {
  const nativeMobile = platform.isTauri && platform.isMobile;
  content.classList.add("backup-page");
  content.innerHTML = `
    <header class="page-heading">
      <h1 tabindex="-1">${t("backup.title")}</h1>
      <p>${t("backup.description")}</p>
    </header>
    <div class="segmented backup-switcher" role="group" aria-label="${t("backup.title")}">
      <button type="button" data-backup-panel="file" aria-controls="backup-file-panel">${icon("lock", 17)} ${t("backup.file.nav")}</button>
      <button type="button" data-backup-panel="gist" aria-controls="backup-gist-panel">${icon("backup", 17)} ${t("backup.gist.nav")}</button>
    </div>
    <div class="backup-grid">
      <section class="backup-panel" id="backup-file-panel" aria-labelledby="file-heading">
        <header class="panel-heading">
          <div class="panel-icon">${icon("lock")}</div>
          <div>
            <h2 id="file-heading">${t("backup.file.title")}</h2>
            <p>${t("backup.file.detail")}</p>
          </div>
        </header>
        <div class="segmented backup-modes" aria-label="${t("backup.file.title")}" role="group">
          <button type="button" data-file-mode="export" aria-pressed="true">${t("backup.file.export")}</button>
          <button type="button" data-file-mode="restore" aria-pressed="false">${t("backup.file.restore")}</button>
        </div>
        <form id="backup-export">
          <fieldset class="backup-fields">
            ${passwordField("export-password", "backup.password", "new-password")}
            ${passwordField("export-confirm", "backup.password.confirm", "new-password")}
            <p class="secondary-text">${t("backup.password.hint")}</p>
            <button class="button-primary" type="submit">${icon("lock", 17)} ${t("backup.prepare")}</button>
          </fieldset>
        </form>
        <div class="backup-artifact" hidden>
          <div class="backup-actions">
            ${nativeMobile
              ? `<button class="button-primary" type="button" id="backup-download">${icon("download", 17)} ${t("backup.download")}</button>`
              : `<a class="button-primary" id="backup-download" rel="noopener">${icon("download", 17)} ${t("backup.download")}</a>`}
            <button type="button" class="button-secondary" id="backup-copy">${icon("copy", 17)} ${t("backup.copy")}</button>
          </div>
          <details>
            <summary>${t("backup.show")}</summary>
            <textarea readonly rows="4" aria-label="${t("backup.show")}" class="mono"></textarea>
          </details>
        </div>
        <form id="backup-restore" hidden>
          <fieldset class="backup-fields">
            <label class="backup-field">
              <span>${t("backup.choose")}</span>
              <input type="file" id="restore-file" accept=".json,application/json" />
            </label>
            <details>
              <summary>${t("backup.or.paste")}</summary>
              <textarea id="restore-text" rows="4" maxlength="${MAX_BACKUP_SIZE}" aria-label="${t("backup.or.paste")}" class="mono" autocomplete="off" spellcheck="false"></textarea>
            </details>
            ${passwordField("restore-password")}
            <button class="button-primary" type="submit">${t("backup.file.restore")}</button>
          </fieldset>
        </form>
        <p class="backup-status" id="file-status" role="status"></p>
      </section>
      <section class="backup-panel" id="backup-gist-panel" aria-labelledby="gist-heading">
        <header class="panel-heading">
          <div class="panel-icon">${icon("backup")}</div>
          <div>
            <h2 id="gist-heading">${t("backup.gist.title")}</h2>
            <p>${t("backup.gist.detail")}</p>
          </div>
        </header>
        <div class="gist-connection">
          <div><span id="gist-last-sync"></span><span class="sync-pending" id="gist-pending" hidden>${t("backup.gist.pending")}</span></div>
          <button type="button" class="text-button" id="gist-copy" hidden>${t("backup.gist.copy-id")}</button>
        </div>
        <form id="gist-form">
          <fieldset class="backup-fields">
            <label class="backup-field" for="gist-id">
              <span>${t("backup.gist.id")}</span>
              <input id="gist-id" type="text" placeholder="${t("backup.gist.id.example")}" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="300" />
            </label>
            <p class="secondary-text" id="gist-create-hint">${t("backup.gist.create.hint")}</p>
            ${passwordField("gist-token", "backup.gist.token")}
            <p class="secondary-text">${t("backup.gist.token.hint")}
              <a href="${TOKEN_HELP}" target="_blank" rel="noopener noreferrer">${t("backup.gist.token.help")}</a>
            </p>
            ${passwordField("gist-password")}
            <div class="backup-fields" id="gist-new-password">
              ${passwordField("gist-confirm", "backup.password.confirm", "new-password")}
              <p class="secondary-text">${t("backup.password.hint")}</p>
            </div>
            <div class="backup-actions">
              <button type="submit" class="button-primary" id="gist-submit"></button>
              <button type="button" class="button-secondary" id="gist-forget" hidden>${t("backup.gist.forget")}</button>
            </div>
          </fieldset>
        </form>
        <p class="backup-status" id="gist-status" role="status"></p>
      </section>
    </div>
    <div class="backup-utilities">
      <section class="device-banner" aria-labelledby="device-heading">
        <div class="panel-icon">${icon("device")}</div>
        <div class="device-summary">
          <h2 id="device-heading">${t("backup.device")}</h2>
          <p id="backup-device-detail"></p>
          <p class="backup-status" id="retention-status" role="status"></p>
        </div>
        <div class="backup-actions">
          <button type="button" class="button-secondary" id="configure-vault">
            ${icon("lock", 16)} ${t(platform.accountStore.isProtected() ? "vault.settings" : "vault.enable")}
          </button>
          ${platform.isWeb && navigator.storage?.persist ? `<button type="button" class="button-secondary" id="backup-retain" hidden>${t("backup.device.retain")}</button>` : ""}
        </div>
      </section>
      <section class="device-banner" aria-labelledby="transfer-heading">
        <div class="panel-icon">${icon("qr")}</div>
        <div class="device-summary">
          <h2 id="transfer-heading">${t("backup.transfer.title")}</h2>
          <p>${t("backup.transfer.detail")}</p>
        </div>
        <button type="button" class="button-secondary" id="backup-transfer">${icon("qr", 16)} ${t("export.title")}</button>
      </section>
    </div>`;

  const find = (selector) => content.querySelector(selector);
  const fileStatus = find("#file-status");
  const gistStatus = find("#gist-status");
  const exportForm = find("#backup-export");
  const restoreForm = find("#backup-restore");
  const gistForm = find("#gist-form");
  const artifact = find(".backup-artifact");
  const gistId = find("#gist-id");
  let backupText = "";
  let downloadName = "";
  let downloadUrl;
  let fileBusy = false;
  find("#configure-vault").addEventListener("click", configureVault);
  const transferButton = find("#backup-transfer");
  transferButton.addEventListener("click", exportMigration);
  const grid = find(".backup-grid");
  const switcher = [...content.querySelectorAll("[data-backup-panel]")];
  function showPanel(panel) {
    grid.dataset.show = panel;
    switcher.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.backupPanel === panel)));
  }
  showPanel(getState().sync ? "gist" : "file");
  switcher.forEach((button) => button.addEventListener("click", () => showPanel(button.dataset.backupPanel)));

  const updateDevice = () => {
    const count = getState()?.accounts.length ?? 0;
    find("#backup-device-detail").textContent = t("backup.device.detail", count);
    transferButton.disabled = count === 0;
  };

  function updateGistControls() {
    const hasId = Boolean(gistId.value.trim());
    find("#gist-submit").innerHTML = icon(hasId ? "sync" : "backup", 17) + " " +
      t(hasId ? "backup.gist.sync" : "backup.gist.create");
    find("#gist-new-password").hidden = hasId;
    find("#gist-create-hint").hidden = hasId;
  }

  function updateConnection() {
    const sync = getState()?.sync;
    find("#gist-copy").hidden = !sync;
    find("#gist-forget").hidden = !sync;
    find("#gist-pending").hidden = !sync?.pending;
    find("#gist-last-sync").textContent = sync?.syncedAt
      ? t("backup.gist.last", new Date(sync.syncedAt).toLocaleString(getLang() === "zh" ? "zh-CN" : "en-US"))
      : t("backup.gist.never");
    updateDevice();
  }

  gistId.value = getState().sync?.gistId || "";
  updateGistControls();
  updateConnection();
  gistId.addEventListener("input", updateGistControls);

  const retain = find("#backup-retain");
  if (retain) {
    const status = find("#retention-status");
    Promise.resolve(navigator.storage.persisted?.()).then((persisted) => {
      retain.hidden = persisted;
      if (persisted) setStatus(status, t("backup.device.retained"));
    }).catch(() => { retain.hidden = false; });
    retain.addEventListener("click", async () => {
      retain.disabled = true;
      const persisted = await navigator.storage.persist().catch(() => false);
      retain.hidden = persisted;
      retain.disabled = false;
      setStatus(status, t(`backup.device.${persisted ? "retained" : "denied"}`));
    });
  }

  function clearArtifact() {
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    artifact.hidden = true;
    artifact.querySelector("textarea").value = "";
    backupText = "";
    downloadName = "";
    downloadUrl = undefined;
  }

  const modes = [...content.querySelectorAll("[data-file-mode]")];
  modes.forEach((button) => button.addEventListener("click", () => {
    if (fileBusy || button.getAttribute("aria-pressed") === "true") return;
    modes.forEach((entry) => entry.setAttribute("aria-pressed", String(entry === button)));
    const exporting = button.dataset.fileMode === "export";
    exportForm.hidden = !exporting;
    restoreForm.hidden = exporting;
    exportForm.reset();
    restoreForm.reset();
    clearArtifact();
    setStatus(fileStatus, "");
  }));

  async function run(form, status, working, task) {
    const fieldset = form.querySelector("fieldset");
    if (fieldset.disabled) return;
    fieldset.disabled = true;
    form.setAttribute("aria-busy", "true");
    setStatus(status, t(working));
    try {
      await task();
    } catch (error) {
      setStatus(status, errorMessage(error), "error");
    } finally {
      fieldset.disabled = false;
      form.removeAttribute("aria-busy");
    }
  }

  exportForm.addEventListener("submit", (event) => {
    event.preventDefault();
    fileBusy = true;
    clearArtifact();
    run(exportForm, fileStatus, "backup.working", async () => {
      const password = find("#export-password").value;
      if (!canCreateBackup(password)) throw new BackupError("weak-password");
      if (password !== find("#export-confirm").value) throw new BackupError("password.mismatch");
      backupText = await encryptBackup(getState().accounts, password);
      if (!content.isConnected) return;
      downloadName = `quick-auth-${new Date().toISOString().slice(0, 10)}.json`;
      if (!nativeMobile) {
        downloadUrl = URL.createObjectURL(new Blob([backupText], { type: "application/json" }));
        const link = find("#backup-download");
        link.href = downloadUrl;
        link.download = downloadName;
      }
      artifact.querySelector("textarea").value = backupText;
      artifact.hidden = false;
      exportForm.reset();
      setStatus(fileStatus, t("backup.prepared"), "success");
    }).finally(() => { fileBusy = false; });
  });

  if (nativeMobile) {
    find("#backup-download").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const outcome = await saveAndroidBackup(downloadName, backupText);
        if (outcome === "error") setStatus(fileStatus, t("backup.download.error"), "error");
        if (outcome === "saved") setStatus(fileStatus, t("backup.download.done"), "success");
      } finally {
        button.disabled = false;
      }
    });
  }

  find("#backup-copy").addEventListener("click", async () => {
    try {
      await platform.copyText(backupText);
      setStatus(fileStatus, t("backup.copied"), "success");
    } catch {
      artifact.querySelector("details").open = true;
      artifact.querySelector("textarea").select();
      setStatus(fileStatus, t("ui.copy.failed"), "error");
    }
  });

  restoreForm.addEventListener("submit", (event) => {
    event.preventDefault();
    fileBusy = true;
    run(restoreForm, fileStatus, "backup.working", async () => {
      const password = find("#restore-password").value;
      const file = find("#restore-file").files[0];
      const pasted = find("#restore-text").value.trim();
      if (!password) throw new BackupError("password.required");
      if (!file && !pasted) throw new BackupError("file.required");
      if (pasted && file) throw new BackupError("file.both");
      if (file?.size > MAX_BACKUP_SIZE) throw new BackupError("too-large");
      const restored = await decryptBackup(pasted || await file.text(), password);
      let result;
      await updateState((state) => {
        result = mergeRestoredAccounts(state.accounts, restored);
        return result.added || result.advanced ? { ...state, accounts: result.accounts } : state;
      });
      restoreForm.reset();
      updateDevice();
      setStatus(fileStatus, t("backup.restored", result.added, result.advanced, result.skipped), "success");
    }).finally(() => { fileBusy = false; });
  });

  gistForm.addEventListener("submit", (event) => {
    event.preventDefault();
    run(gistForm, gistStatus, "backup.gist.working", async () => {
      const token = find("#gist-token").value.trim();
      const password = find("#gist-password").value;
      const target = gistId.value.trim();
      if (!token) throw new BackupError("gist.token.required");
      if (!password) throw new BackupError("password.required");

      if (!target) {
        if (!canCreateBackup(password)) throw new BackupError("weak-password");
        if (password !== find("#gist-confirm").value) throw new BackupError("password.mismatch");
        await updateState(async (state) => {
          const sync = await createGist(state.accounts, token, password);
          gistId.value = sync.gistId;
          updateGistControls();
          return { ...state, sync };
        });
        find("#gist-confirm").value = "";
        updateConnection();
        setStatus(gistStatus, t("backup.gist.created"), "success");
        return;
      }

      const id = parseGistId(target);
      let resolutions;
      while (content.isConnected) {
        let conflicts;
        const state = await updateState(async (current) => {
          const result = await syncGist(current, { gistId: id, token, password, resolutions });
          conflicts = result.conflicts;
          if (conflicts) return current;
          return { ...current, accounts: result.accounts, sync: result.sync };
        });
        if (!conflicts) {
          gistId.value = id;
          updateConnection();
          setStatus(gistStatus, t("backup.gist.done", state.accounts.length), "success");
          return;
        }
        if (!content.isConnected) return;
        setStatus(gistStatus, t("backup.conflicts.pending"));
        const choice = await resolveConflicts(conflicts);
        if (!choice) return;
        resolutions = new Map([...(resolutions || []), ...choice]);
        setStatus(gistStatus, t("backup.gist.working"));
      }
    });
  });

  find("#gist-copy").addEventListener("click", async () => {
    try {
      await platform.copyText(getState().sync?.gistId || gistId.value);
      setStatus(gistStatus, t("backup.gist.id.copied"), "success");
    } catch {
      setStatus(gistStatus, t("ui.copy.failed"), "error");
    }
  });

  find("#gist-forget").addEventListener("click", async () => {
    if (!await confirm(t("backup.gist.forget.prompt"))) return;
    run(gistForm, gistStatus, "backup.working", async () => {
      await updateState((state) => ({ ...state, sync: null }));
      gistForm.reset();
      updateGistControls();
      updateConnection();
      setStatus(gistStatus, t("backup.gist.forgotten"), "success");
    });
  });

  return { dispose: clearArtifact, update: updateConnection };
}
