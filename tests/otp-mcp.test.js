import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("OTP tools work through an MCP stdio connection", { timeout: 15000 }, async (t) => {
  const script = fileURLToPath(new URL("../scripts/otp-mcp.mjs", import.meta.url));
  const child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout });
  t.after(() => {
    lines.close();
    child.kill();
  });

  const replies = lines[Symbol.asyncIterator]();
  let nextId = 0;
  function send(message) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }
  async function request(method, params) {
    const id = ++nextId;
    send({ id, method, params });
    for (let reply = await replies.next(); !reply.done; reply = await replies.next()) {
      const message = JSON.parse(reply.value);
      if (message.id === undefined) continue;
      assert.equal(message.id, id);
      assert.equal(message.error, undefined, JSON.stringify(message));
      return message.result;
    }
    assert.fail(`The MCP server closed before replying to ${method}.`);
  }
  const call = (name, args) => request("tools/call", { name, arguments: args });

  const initialized = await request("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "quick-auth-test", version: "1.0.0" },
  });
  assert.equal(initialized.protocolVersion, "2025-11-25");
  send({ method: "notifications/initialized" });
  const { tools } = await request("tools/list", {});
  assert.deepEqual(tools.map(({ name }) => name).sort(), ["otp_compare", "otp_fixture"]);

  for (const [fixture, code] of [
    ["totp-sha1-8", "94287082"],
    ["totp-sha256-8", "46119246"],
    ["totp-sha512-8", "90693936"],
    ["totp-sha1-6-60s", "755224"],
  ]) {
    const { structuredContent } = await call("otp_fixture", { fixture, timestamp: 59 });
    assert.equal(structuredContent.code, code);
    assert.equal(structuredContent.timestamp, 59);
    assert.equal(structuredContent.expiresAt, 60);
    assert.equal(structuredContent.secondsRemaining, 1);
    assert.equal(new URL(structuredContent.enrollmentUri).searchParams.get("period"), String(structuredContent.period));
  }

  const fixture = "hotp-sha1-6";
  const { structuredContent: hotp } = await call("otp_fixture", { fixture, counter: 1 });
  assert.equal(hotp.code, "287082");
  assert.equal(hotp.counter, 1);
  assert.equal(new URL(hotp.enrollmentUri).searchParams.get("counter"), "1");

  const { structuredContent: current } = await call("otp_fixture", {});
  const observations = {
    website: { code: `${current.code.slice(0, 3)} ${current.code.slice(3)}` },
    service: { code: current.code, accepted: true },
  };
  const { structuredContent: match } = await call("otp_compare", { timestamp: current.timestamp, ...observations });
  assert.equal(match.passed, true);

  const { structuredContent: mismatch } = await call("otp_compare", {
    fixture: "totp-sha1-8",
    timestamp: 1111111109,
    website: { code: "7081804" },
    service: { code: "07081804", accepted: false },
  });
  assert.equal(mismatch.website.matchesExpected, false);
  assert.equal(mismatch.service.matchesExpected, true);
  assert.equal(mismatch.service.accepted, false);
  assert.equal(mismatch.passed, false);

  assert.equal((await call("otp_compare", observations)).isError, true);
  assert.equal((await call("otp_fixture", { counter: 0 })).isError, true);
  assert.equal((await call("otp_fixture", { secret: "UNSUPPORTED" })).isError, true);
});
