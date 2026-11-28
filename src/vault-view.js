import { AccountStoreError, VaultError } from "./account-store.js";
import { t } from "./i18n.js";
import { icon, openDialog } from "./ui.js";

function vaultMessage(error) {
  if (error instanceof VaultError) return t(`vault.error.${error.reason}`);
  if (error instanceof AccountStoreError) return t("ui.storage.save.error");
  return t("backup.error.generic");
}

function passwordField(id, label, mode) {
  return `<label class="backup-field" for="${id}">
    <span>${t(label)}</span>
    <input id="${id}" type="password" autocomplete="${mode}" maxlength="1024" required />
  </label>`;
}

export function renderVaultUnlock(content, unlock) {
  content.classList.add("vault-page");
  content.innerHTML = `
    <section class="backup-panel vault-panel" aria-labelledby="vault-heading">
      <div class="empty-symbol">${icon("lock", 27)}</div>
      <h1 id="vault-heading">${t("vault.locked")}</h1>
      <p class="secondary-text">${t("vault.locked.detail")}</p>
      <form class="backup-fields">
        ${passwordField("unlock-vault-password", "vault.password", "current-password")}
        <button class="button-primary" type="submit">${t("vault.unlock")}</button>
        <p class="backup-status" role="status"></p>
      </form>
    </section>`;
  const form = content.querySelector("form");
  const status = form.querySelector(".backup-status");
  const input = form.querySelector("input");
  const submit = form.querySelector("button");
  input.focus();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const password = input.value;
    submit.disabled = true;
    status.textContent = t("vault.unlocking");
    status.dataset.tone = "";
    try {
      await unlock(password);
    } catch (error) {
      status.dataset.tone = "error";
      status.textContent = vaultMessage(error);
      input.select();
    } finally {
      submit.disabled = false;
    }
  });
}

export function showVaultSettings(protectedOnDisk, update) {
  const dialog = openDialog(t(protectedOnDisk ? "vault.disable" : "vault.enable"), `
    <p class="secondary-text">${t(protectedOnDisk ? "vault.disable.detail" : "vault.enable.detail")}</p>
    <form class="vault-settings">
      <div class="backup-fields">
        ${passwordField("vault-password", "vault.password", protectedOnDisk ? "current-password" : "new-password")}
        ${protectedOnDisk ? "" : passwordField("vault-password-confirm", "vault.password.confirm", "new-password")}
      </div>
      <p class="backup-status" role="status"></p>
      <div class="dialog-actions">
        <button class="button-secondary" type="button" data-cancel>${t("ui.cancel")}</button>
        <button class="button-primary" type="submit">${t(protectedOnDisk ? "vault.disable" : "vault.enable")}</button>
      </div>
    </form>`);
  const form = dialog.querySelector("form");
  const status = form.querySelector(".backup-status");
  const input = form.querySelector("input");
  const cancel = form.querySelector("[data-cancel]");
  const close = dialog.querySelector("[data-close-dialog]");
  const submit = form.querySelector('button[type="submit"]');
  input.focus();
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (submit.disabled) event.preventDefault(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const password = input.value;
    if (!protectedOnDisk && password !== form.querySelector("#vault-password-confirm").value) {
      status.dataset.tone = "error";
      status.textContent = t("vault.error.mismatch");
      return;
    }
    submit.disabled = cancel.disabled = close.disabled = true;
    status.dataset.tone = "";
    status.textContent = t("vault.saving");
    try {
      await update(password);
      dialog.close();
    } catch (error) {
      status.dataset.tone = "error";
      status.textContent = vaultMessage(error);
    } finally {
      submit.disabled = cancel.disabled = close.disabled = false;
    }
  });
}
