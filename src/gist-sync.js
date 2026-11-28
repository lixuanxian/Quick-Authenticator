import { accountIdentity, BackupError, decryptBackup, encryptBackup, fingerprintAccount, validateAccounts } from "./backup.js";

const API = "https://api.github.com/gists";
const GIST_ID = /^[0-9a-f]{5,64}$/i;
export const GIST_FILE = "quick-auth-backup.json";

export function parseGistId(value) {
  const input = value.trim();
  if (GIST_ID.test(input)) return input.toLowerCase();
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new BackupError("gist-id");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (url.protocol !== "https:" || url.host !== "gist.github.com" || url.username || url.password ||
      parts.length < 1 || parts.length > 2 || !GIST_ID.test(parts[parts.length - 1])) {
    throw new BackupError("gist-id");
  }
  return parts[parts.length - 1].toLowerCase();
}

function gistPath(id) {
  if (!GIST_ID.test(id)) throw new BackupError("gist-id");
  return `/${id}`;
}

async function requestGist(token, path, method = "GET", body) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(API + path, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    if (!response.ok) throw new BackupError("github-http", response.status);
    return await response.json();
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError("github-network");
  } finally {
    clearTimeout(timeout);
  }
}

function readGistFile(gist) {
  if (gist?.public !== false) throw new BackupError("gist-public");
  const file = gist.files?.[GIST_FILE];
  if (file?.truncated) throw new BackupError("too-large");
  if (typeof file?.content !== "string") throw new BackupError("gist-file");
  return file.content;
}

async function indexAccounts(accounts) {
  const rows = await Promise.all(validateAccounts(accounts).map(async (account) => [
    account.id, { account, fingerprint: await fingerprintAccount(account) },
  ]));
  return new Map(rows);
}

function snapshot(index) {
  return Object.fromEntries([...index].map(([id, row]) => [id, row.fingerprint]));
}

function mergedCounter(local, remote) {
  if (local?.account_type !== "hotp" || remote?.account_type !== "hotp") return null;
  const { counter: localCounter, ...localFields } = local;
  const { counter: remoteCounter, ...remoteFields } = remote;
  if (JSON.stringify(localFields) !== JSON.stringify(remoteFields)) return null;
  return localCounter < remoteCounter ? remote : local;
}

function mergeNewDuplicates(accounts, local, remote, baseline) {
  const identities = new Map();
  const aliases = new Set();
  for (const account of accounts) {
    if (!local.has(account.id) && remote.has(account.id) &&
        !Object.prototype.hasOwnProperty.call(baseline ?? {}, account.id)) {
      identities.set(accountIdentity(account), account);
    }
  }
  for (const account of accounts) {
    if (!local.has(account.id) || remote.has(account.id) ||
        Object.prototype.hasOwnProperty.call(baseline ?? {}, account.id)) continue;
    const same = identities.get(accountIdentity(account));
    if (!same) continue;
    same.favorite ||= account.favorite;
    if (same.account_type === "hotp") same.counter = Math.max(same.counter, account.counter);
    aliases.add(account.id);
  }
  return accounts.filter((account) => !aliases.has(account.id));
}

// A prior common snapshot distinguishes a deletion from an account the device never saw.
function mergeAccounts(local, remote, baseline, resolutions) {
  const accounts = [];
  const conflicts = [];
  const ids = new Set([...local.keys(), ...remote.keys()]);
  for (const id of ids) {
    const here = local.get(id);
    const there = remote.get(id);
    const prior = baseline && Object.prototype.hasOwnProperty.call(baseline, id) ? baseline[id] : undefined;
    let selected;
    if (here?.fingerprint === there?.fingerprint) selected = here?.account;
    else if (here?.fingerprint === prior) selected = there?.account;
    else if (there?.fingerprint === prior) selected = here?.account;
    else {
      selected = mergedCounter(here?.account, there?.account);
      if (!selected) {
        const key = `${id}:${here?.fingerprint ?? "-"}:${there?.fingerprint ?? "-"}`;
        const choice = resolutions?.get(key);
        if (!choice) {
          conflicts.push({ key, local: here?.account, remote: there?.account });
          continue;
        }
        selected = choice === "local" ? here?.account : there?.account;
      }
    }
    if (selected) accounts.push(selected);
  }
  return { accounts, conflicts };
}

export async function createGist(accounts, token, password) {
  const index = await indexAccounts(accounts);
  const content = await encryptBackup(accounts, password);
  const gist = await requestGist(token, "", "POST", {
    public: false,
    description: "Quick Auth encrypted OTP backup",
    files: { [GIST_FILE]: { content } },
  });
  if (!GIST_ID.test(gist?.id ?? "") || gist.public !== false) throw new BackupError("gist-response");
  return { gistId: gist.id, base: snapshot(index), syncedAt: new Date().toISOString() };
}

export async function syncGist(state, { gistId, token, password, resolutions }) {
  const path = gistPath(gistId);
  const gist = await requestGist(token, path);
  const original = readGistFile(gist);
  const [local, remote] = await Promise.all([
    indexAccounts(state.accounts),
    decryptBackup(original, password).then(indexAccounts),
  ]);
  const baseline = state.sync?.gistId === gistId ? state.sync.base : null;
  const { accounts: candidates, conflicts } = mergeAccounts(local, remote, baseline, resolutions);
  if (conflicts.length) return { conflicts };

  const accounts = mergeNewDuplicates(candidates, local, remote, baseline);
  const merged = await indexAccounts(accounts);
  const equal = merged.size === remote.size &&
    [...merged].every(([id, row]) => row.fingerprint === remote.get(id)?.fingerprint);
  if (!equal) {
    const content = await encryptBackup(accounts, password);
    // GitHub Gist PATCH has no documented atomic version precondition.
    const latest = await requestGist(token, path);
    if (readGistFile(latest) !== original) throw new BackupError("gist-changed");
    const updated = await requestGist(token, path, "PATCH", { files: { [GIST_FILE]: { content } } });
    if (readGistFile(updated) !== content) throw new BackupError("gist-changed");
  }
  return { accounts, sync: { gistId, base: snapshot(merged), syncedAt: new Date().toISOString() } };
}
