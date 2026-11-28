import { deriveDocumentKey, fromBase64, openBytes, randomBytes, sealBytes, toBase64 } from "./encrypted-document.js";

const vaultFormat = "quick-auth-local-vault";
const vaultVersion = 1;
const vaultContext = `${vaultFormat}:${vaultVersion}`;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export class AccountStoreError extends Error {
  constructor(cause) {
    super("Quick Auth could not access its local account data.", { cause });
  }
}

export class VaultError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

function readState(raw) {
  if (raw == null || Array.isArray(raw)) {
    return { version: 1, accounts: raw ?? [], sync: null };
  }
  if (raw.version !== 1 || !Array.isArray(raw.accounts)) {
    throw new Error("Unsupported local account data.");
  }
  return raw;
}

export function createAccountStore({ read, write, locks }) {
  let pending = Promise.resolve();
  let key;
  let activeSalt;

  async function readRecord() {
    try {
      return await read();
    } catch (error) {
      throw new AccountStoreError(error);
    }
  }

  async function writeRecord(value, record) {
    try {
      await write(value, record);
    } catch (error) {
      throw new AccountStoreError(error);
    }
  }

  function enqueue(task, exclusive = false) {
    const result = pending.then(() =>
      exclusive && locks ? locks.request("quick-auth-accounts", task) : task());
    pending = result.catch(() => {});
    return result;
  }

  function clearKey() {
    key = undefined;
    activeSalt = undefined;
  }

  function vaultSalt(value) {
    if (value?.format !== vaultFormat) return undefined;
    try {
      if (value.version !== vaultVersion) throw new Error("Unsupported local vault format.");
      return fromBase64(value.salt, 16);
    } catch (error) {
      throw new AccountStoreError(error);
    }
  }

  async function readPlain(value, credentials) {
    try {
      const plaintext = credentials ? await openBytes(value, credentials, vaultContext) : null;
      return readState(plaintext ? JSON.parse(decoder.decode(plaintext)) : value);
    } catch (error) {
      throw new AccountStoreError(error);
    }
  }

  async function encodeState(state, credentials, salt) {
    const payload = encoder.encode(JSON.stringify(state));
    return { format: vaultFormat, version: vaultVersion, salt, ...await sealBytes(payload, credentials, vaultContext) };
  }

  async function decodeRecord({ data }) {
    if (!vaultSalt(data)) {
      clearKey();
      return readPlain(data);
    }
    if (!key || activeSalt !== data.salt) {
      clearKey();
      throw new VaultError("locked");
    }
    return readPlain(data, key);
  }

  async function withPassword(data, password) {
    const salt = vaultSalt(data);
    if (!salt) return { state: await readPlain(data) };
    const credentials = await deriveDocumentKey(password, salt, ["encrypt", "decrypt"]);
    let plaintext;
    try {
      plaintext = await openBytes(data, credentials, vaultContext);
    } catch {
      throw new VaultError("decrypt");
    }
    try {
      return { key: credentials, state: readState(JSON.parse(decoder.decode(plaintext))) };
    } catch (error) {
      throw new AccountStoreError(error);
    }
  }

  return {
    load() {
      return enqueue(async () => decodeRecord(await readRecord()));
    },
    update(change) {
      return enqueue(async () => {
        const record = await readRecord();
        const state = await decodeRecord(record);
        const next = await change(state);
        if (next !== state) {
          await writeRecord(key ? await encodeState(next, key, activeSalt) : next, record);
        }
        return next;
      }, true);
    },
    isProtected() {
      return Boolean(key);
    },
    enableProtection(password) {
      return enqueue(async () => {
        const record = await readRecord();
        if (vaultSalt(record.data)) throw new VaultError("already-enabled");
        if (password.trim().length < 12) throw new VaultError("weak-password");
        const state = await readPlain(record.data);
        const salt = randomBytes(16);
        const credentials = await deriveDocumentKey(password, salt, ["encrypt", "decrypt"]);
        const encodedSalt = toBase64(salt);
        await writeRecord(await encodeState(state, credentials, encodedSalt), record);
        key = credentials;
        activeSalt = encodedSalt;
        return state;
      }, true);
    },
    disableProtection(password) {
      return enqueue(async () => {
        const record = await readRecord();
        const result = await withPassword(record.data, password);
        if (result.key) await writeRecord(result.state, record);
        clearKey();
        return result.state;
      }, true);
    },
    unlock(password) {
      return enqueue(async () => {
        const { data } = await readRecord();
        const result = await withPassword(data, password);
        key = result.key;
        activeSalt = result.key ? data.salt : undefined;
        return result.state;
      });
    },
    lock() {
      return enqueue(clearKey);
    },
  };
}
