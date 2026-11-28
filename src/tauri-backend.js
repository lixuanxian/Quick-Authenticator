// ── Tauri Backend (Windows / Android) ─────────────────────────────────────────
// OTP logic is shared with web-backend.js (single JS implementation).
// This file handles Tauri-specific storage, clipboard and window controls.

import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

// ── Shared OTP functions (from web-backend.js) ──────────────────────────────
export {
  generateTotp, generateHotp, generateAllTotp,
  parseOtpauthUri, validateSecret, generateNewSecret,
} from './web-backend.js';

// ── Storage (tauri-plugin-store) ─────────────────────────────────────────────
export async function readAccountData() {
  const stamp = await invoke("read_account_data");
  if (stamp === null) return { stamp, data: null };
  const document = JSON.parse(stamp);
  if (!document || typeof document !== "object" || Array.isArray(document)) {
    throw new Error("Invalid local account file.");
  }
  return { stamp, data: document.accounts ?? null, document };
}

export async function writeAccountData(data, { stamp, document }) {
  await invoke("write_account_data", {
    expected: stamp,
    contents: JSON.stringify({ ...document, accounts: data }),
  });
}

// ── Clipboard ────────────────────────────────────────────────────────────────
export async function copyText(text) {
  await writeText(await text);
}

// ── Window controls (desktop only) ───────────────────────────────────────────
export function startDragging() { getCurrentWindow().startDragging(); }
export function closeWindow() { getCurrentWindow().close(); }
export function minimizeWindow() { getCurrentWindow().minimize(); }
export function toggleMaximize() { getCurrentWindow().toggleMaximize(); }
