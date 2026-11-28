import { deriveDocumentKey, fromBase64, openBytes, randomBytes, sealBytes, toBase64 } from "./encrypted-document.js";

const FORMAT = "quick-auth-otp-backup";
const VERSION = 1;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const context = `${FORMAT}:${VERSION}`;
export const MAX_BACKUP_SIZE = 950_000;

export class BackupError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export function canonicalAccount(account) {
  const {
    id, name, secret, issuer = "", algorithm = "SHA1", digits = 6, period = 30,
    account_type = "totp", counter = 0, favorite = false, icon = null,
  } = account ?? {};
  const key = typeof secret === "string" ? secret.replace(/[\s=]/g, "").toUpperCase() : "";
  if (typeof id !== "string" || !/^[\w-]{1,128}$/.test(id) ||
      typeof name !== "string" || typeof issuer !== "string" ||
      !/^[A-Z2-7]{2,}$/.test(key) || !["SHA1", "SHA256", "SHA512"].includes(algorithm) ||
      !Number.isInteger(digits) || digits < 1 || digits > 10 ||
      !Number.isSafeInteger(period) || period < 1 ||
      !["totp", "hotp"].includes(account_type) ||
      !Number.isSafeInteger(counter) || counter < 0 || typeof favorite !== "boolean" ||
      (icon !== null && typeof icon !== "string")) {
    throw new BackupError("invalid-accounts");
  }
  return { id, name, issuer, secret: key, algorithm, digits, period, account_type, counter, icon, favorite };
}

export function validateAccounts(accounts) {
  if (!Array.isArray(accounts)) throw new BackupError("invalid-accounts");
  const ids = new Set();
  return accounts.map((account) => {
    const normalized = canonicalAccount(account);
    if (ids.has(normalized.id)) throw new BackupError("invalid-accounts");
    ids.add(normalized.id);
    return normalized;
  });
}

export function canCreateBackup(password) {
  return password.trim().length >= 12;
}

export async function encryptBackup(accounts, password) {
  if (!canCreateBackup(password)) throw new BackupError("weak-password");
  const plaintext = encoder.encode(JSON.stringify({ accounts: validateAccounts(accounts) }));
  if (plaintext.length > MAX_BACKUP_SIZE * 0.75) throw new BackupError("too-large");
  const salt = randomBytes(16);
  const key = await deriveDocumentKey(password, salt, ["encrypt"]);
  const result = JSON.stringify({
    format: FORMAT,
    version: VERSION,
    salt: toBase64(salt),
    ...await sealBytes(plaintext, key, context),
  });
  if (result.length > MAX_BACKUP_SIZE) throw new BackupError("too-large");
  return result;
}

export async function decryptBackup(content, password) {
  if (typeof content !== "string") throw new BackupError("invalid-file");
  if (content.length > MAX_BACKUP_SIZE) throw new BackupError("too-large");
  let salt, file;
  try {
    file = JSON.parse(content);
    if (file?.format !== FORMAT) throw new BackupError("invalid-file");
    if (file.version !== VERSION) throw new BackupError("unsupported-version");
    salt = fromBase64(file.salt, 16);
    fromBase64(file.iv, 12);
    const data = fromBase64(file.data);
    if (data.length < 16) throw new BackupError("invalid-file");
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError("invalid-file");
  }
  const key = await deriveDocumentKey(password, salt, ["decrypt"]);
  let plaintext;
  try {
    plaintext = await openBytes(file, key, context);
  } catch {
    throw new BackupError("decrypt-failed");
  }
  try {
    return validateAccounts(JSON.parse(decoder.decode(plaintext))?.accounts);
  } catch {
    throw new BackupError("invalid-accounts");
  }
}

export async function fingerprintAccount(account) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(account)));
  return toBase64(new Uint8Array(digest));
}

function sameOtp(a, b) {
  return a.account_type === b.account_type && a.secret === b.secret &&
    a.algorithm === b.algorithm && a.digits === b.digits &&
    (a.account_type === "hotp" || a.period === b.period);
}

export function accountIdentity(account) {
  const type = account.account_type || "totp";
  return JSON.stringify([
    account.issuer || "", account.name,
    typeof account.secret === "string" ? account.secret.replace(/[\s=]/g, "").toUpperCase() : null,
    type, account.algorithm || "SHA1", account.digits || 6,
    type === "hotp" ? null : account.period || 30,
  ]);
}

function latestCounter(a, b) {
  return a.account_type === "hotp" && sameOtp(a, b) && b.counter > a.counter
    ? { ...a, counter: b.counter }
    : a;
}

export function mergeRestoredAccounts(current, restored) {
  const result = new Map(current.map((account) => [account.id, account]));
  const identities = new Map(current.map((account) => [accountIdentity(account), account]));
  let added = 0;
  let advanced = 0;
  let skipped = 0;

  for (const account of restored) {
    const identity = accountIdentity(account);
    const existing = result.get(account.id) ?? identities.get(identity);
    if (!existing) {
      result.set(account.id, account);
      identities.set(identity, account);
      added++;
      continue;
    }
    const local = canonicalAccount(existing);
    const merged = latestCounter(local, account);
    if (merged !== local) {
      result.set(existing.id, { ...existing, counter: merged.counter });
      identities.set(accountIdentity(existing), merged);
      advanced++;
    } else {
      skipped++;
    }
  }
  return { accounts: [...result.values()], added, advanced, skipped };
}
