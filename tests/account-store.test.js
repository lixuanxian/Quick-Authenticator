import assert from "node:assert/strict";
import test from "node:test";
import { AccountStoreError, createAccountStore, VaultError } from "../src/account-store.js";

const password = "local test vault phrase";
const legacy = [
  {
    id: "legacy", account_type: "hotp", counter: 8, name: "Demo",
    issuer: "Example", secret: "JBSWY3DPEHPK3PXP",
  },
];

function memoryStore(initial) {
  let data = structuredClone(initial);
  let fail = false;
  const adapter = {
    async read() { return { data: structuredClone(data) }; },
    async write(next) {
      if (fail) {
        fail = false;
        throw new Error("Storage is full.");
      }
      data = structuredClone(next);
    },
  };
  return {
    open: () => createAccountStore(adapter),
    raw: () => structuredClone(data),
    failWrite: () => { fail = true; },
  };
}

test("legacy accounts survive a failed save and concurrent changes are serialized", async () => {
  const storage = memoryStore(legacy);
  const store = storage.open();
  assert.deepEqual((await store.load()).accounts, legacy);

  const advance = (state) => ({
    ...state, accounts: [{ ...state.accounts[0], counter: state.accounts[0].counter + 1 }],
  });
  storage.failWrite();
  await assert.rejects(store.update(advance), AccountStoreError);
  assert.deepEqual(storage.raw(), legacy);

  await Promise.all([store.update(advance), store.update(advance)]);
  assert.equal(storage.raw().version, 1);
  assert.equal(storage.raw().accounts[0].counter, 10);
});

test("local vault seals legacy data and requires the password after reopening", async () => {
  const storage = memoryStore(legacy);
  const store = storage.open();
  await store.enableProtection(password);
  const encrypted = storage.raw();
  assert.equal(encrypted.format, "quick-auth-local-vault");
  assert(!JSON.stringify(encrypted).includes(legacy[0].secret));
  assert(!JSON.stringify(encrypted).includes(password));

  await store.update((state) => ({ ...state, accounts: [{ ...state.accounts[0], favorite: true }] }));
  assert.notEqual(storage.raw().iv, encrypted.iv);
  assert.equal(storage.raw().salt, encrypted.salt);
  await store.lock();
  await assert.rejects(store.load(), { reason: "locked" });
  const reopened = storage.open();
  await assert.rejects(reopened.unlock("wrong password"), { reason: "decrypt" });
  await assert.rejects(reopened.load(), VaultError);
  assert.equal((await reopened.unlock(password)).accounts[0].favorite, true);
  await assert.rejects(reopened.disableProtection("wrong password"), { reason: "decrypt" });
  await reopened.disableProtection(password);
  assert.equal(storage.raw().accounts[0].favorite, true);
  assert.equal(reopened.isProtected(), false);
});

test("another tab cannot overwrite a protected vault with stale plaintext", async () => {
  const storage = memoryStore(legacy);
  const first = storage.open();
  const other = storage.open();
  await other.load();
  await first.enableProtection(password);
  await assert.rejects(other.update((state) => ({ ...state, accounts: [] })), { reason: "locked" });
  assert.equal((await other.unlock(password)).accounts.length, 1);
});
