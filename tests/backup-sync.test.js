import assert from "node:assert/strict";
import test from "node:test";
import { decryptBackup, encryptBackup, mergeRestoredAccounts } from "../src/backup.js";
import { createGist, GIST_FILE, parseGistId, syncGist } from "../src/gist-sync.js";
import { generateHotp, generateTotp, parseOtpauthUri } from "../src/web-backend.js";

const password = "backup test secret phrase";
const gistId = "0123456789abcdeffedcba9876543210";
const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const account = { id: "test", name: "示例 / Example", issuer: "Example", secret, account_type: "hotp", counter: 0 };

function github(t) {
  let content;
  let visibility = false;
  let onRead;
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, `https://api.github.com/gists${options.method === "POST" ? "" : `/${gistId}`}`);
    assert.equal(options.headers.Authorization, "Bearer test-token");
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    requests.push(options.method);
    if (options.method === "GET") onRead?.();
    else {
      const body = JSON.parse(options.body);
      if (options.method === "POST") assert.equal(body.public, false);
      content = body.files[GIST_FILE].content;
      assert(!content.includes(secret));
      assert(!content.includes(password));
      assert(!content.includes(account.name));
    }
    return Response.json({ id: gistId, public: visibility, files: { [GIST_FILE]: { content } } });
  });
  return {
    requests,
    publish: async (accounts) => { content = await encryptBackup(accounts, password); },
    deferChange: async (accounts) => {
      const latest = await encryptBackup(accounts, password);
      let reads = 0;
      onRead = () => { if (++reads === 2) content = latest; };
    },
    setPublic: () => { visibility = true; },
  };
}

const auth = { gistId, token: "test-token", password };

test("backup encryption authenticates the payload and preserves account settings", async () => {
  const input = [{ ...account, counter: 9, favorite: true }];
  const encrypted = await encryptBackup(input, password);
  assert.notEqual(await encryptBackup(input, password), encrypted);
  const [result] = await decryptBackup(encrypted, password);
  assert.equal(result.name, account.name);
  assert.equal(result.secret, secret);
  assert.equal(result.counter, 9);
  assert.equal(result.favorite, true);
  await assert.rejects(decryptBackup(encrypted, "wrong"), { code: "decrypt-failed" });
  const corrupted = JSON.parse(encrypted);
  corrupted.data = (corrupted.data.startsWith("A") ? "B" : "A") + corrupted.data.slice(1);
  await assert.rejects(decryptBackup(JSON.stringify(corrupted), password), { code: "decrypt-failed" });
});

test("file restore retains existing accounts and advances matching HOTP counters", async () => {
  const restored = await decryptBackup(await encryptBackup([
    { ...account, id: "other-device", counter: 8 },
    { ...account, id: "new", name: "New account", account_type: "totp" },
  ], password), password);
  const existing = { ...account, favorite: true };
  const result = mergeRestoredAccounts([existing], restored);
  assert.equal(result.accounts.length, 2);
  assert.equal(result.accounts[0].id, existing.id);
  assert.equal(result.accounts[0].counter, 8);
  assert.equal(result.accounts[0].favorite, true);
  assert.deepEqual([result.added, result.advanced, result.skipped], [1, 1, 0]);
});

test("Gist merges independent additions, deduplicates accounts, and preserves the highest HOTP counter", async (t) => {
  const remote = github(t);
  const base = await createGist([account], auth.token, password);
  await remote.publish([{ ...account, counter: 5 }, { ...account, id: "remote", name: "Shared" }]);
  const local = [
    { ...account, counter: 2 },
    { ...account, id: "local", name: "Shared", favorite: true, counter: 7 },
  ];
  const synced = await syncGist({ accounts: local, sync: base }, auth);
  assert.deepEqual(synced.accounts.map((entry) => [entry.id, entry.counter, entry.favorite]), [
    ["test", 5, false], ["remote", 7, true],
  ]);
  assert.deepEqual(remote.requests, ["POST", "GET", "GET", "PATCH"]);
});

test("Gist requires a choice for simultaneous edits and propagates a known deletion", async (t) => {
  const remote = github(t);
  const base = await createGist([account], auth.token, password);
  await remote.publish([{ ...account, name: "Remote edit" }]);
  const state = { accounts: [{ ...account, name: "Local edit" }], sync: base };
  const { conflicts } = await syncGist(state, auth);
  assert.equal(conflicts.length, 1);
  assert.deepEqual(remote.requests, ["POST", "GET"]);
  const accepted = await syncGist(state, { ...auth, resolutions: new Map([[conflicts[0].key, "remote"]]) });
  assert.equal(accepted.accounts[0].name, "Remote edit");
  await remote.publish([]);
  const removed = await syncGist(accepted, auth);
  assert.deepEqual(removed.accounts, []);
  assert(!remote.requests.includes("PATCH"));
});

test("Gist will not update a public vault or overwrite a newly changed remote file", async (t) => {
  const remote = github(t);
  const base = await createGist([account], auth.token, password);
  const state = { accounts: [{ ...account, name: "Local edit" }], sync: base };
  await remote.deferChange([{ ...account, name: "New remote edit" }]);
  await assert.rejects(syncGist(state, auth), { code: "gist-changed" });
  remote.setPublic();
  await assert.rejects(syncGist(state, auth), { code: "gist-public" });
  assert(!remote.requests.includes("PATCH"));
  assert.equal(parseGistId(`https://gist.github.com/owner/${gistId}`), gistId);
  assert.throws(() => parseGistId(`https://example.com/${gistId}`), { code: "gist-id" });
});

test("OTP generation still matches the HOTP and TOTP reference values", async () => {
  assert.equal((await generateHotp(account)).code, "755224");
  assert.equal((await generateHotp({ ...account, counter: 1 })).code, "287082");
  assert.equal((await generateTotp({ ...account, period: 30, digits: 8 }, 59)).code, "94287082");
  const imported = await parseOtpauthUri(`otpauth://totp/Example:demo?secret=${secret}&period=45&digits=8`);
  assert.equal(imported.period, 45);
  assert.equal(imported.digits, 8);
});
