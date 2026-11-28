import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import pkg from "../package.json" with { type: "json" };
import { generateHotp, generateTotp, parseOtpauthUri } from "../src/web-backend.js";

// Public test keys from RFC 4226 and RFC 6238, encoded as Base32.
const testSecrets = {
  SHA1: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
  SHA256: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA",
  SHA512: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA",
};

const fixtures = {
  "totp-sha1-6": { type: "totp", algorithm: "SHA1", digits: 6, period: 30 },
  "totp-sha1-6-60s": { type: "totp", algorithm: "SHA1", digits: 6, period: 60 },
  "totp-sha1-8": { type: "totp", algorithm: "SHA1", digits: 8, period: 30 },
  "totp-sha256-8": { type: "totp", algorithm: "SHA256", digits: 8, period: 30 },
  "totp-sha512-8": { type: "totp", algorithm: "SHA512", digits: 8, period: 30 },
  "hotp-sha1-6": { type: "hotp", algorithm: "SHA1", digits: 6 },
};

const fixtureFields = {
  fixture: z.enum(Object.keys(fixtures)).default("totp-sha1-6"),
  timestamp: z.int().min(0).max(Number.MAX_SAFE_INTEGER - 60).optional()
    .describe("TOTP only. Unix time in seconds. Defaults to the current time for otp_fixture and is required for otp_compare."),
  counter: z.int().nonnegative().optional()
    .describe("HOTP only. Counter at which to generate the code. Defaults to 0 for otp_fixture and is required for otp_compare."),
};
const observation = z.strictObject({
  code: z.string().regex(/^(?:[0-9]{1,10}|[0-9]{3} [0-9]{3}|[0-9]{4} [0-9]{4})$/)
    .describe("Displayed or submitted test code, including any leading zeros and the optional display space."),
  accepted: z.boolean().optional().describe("Whether this side accepted the submitted code, when testing a verifier."),
});

async function generateFixture({ fixture, timestamp, counter }, requirePosition) {
  const { type, algorithm, digits, period } = fixtures[fixture];
  const isTotp = type === "totp";
  if (isTotp && counter !== undefined) throw new Error("counter is only valid for HOTP fixtures.");
  if (!isTotp && timestamp !== undefined) throw new Error("timestamp is only valid for TOTP fixtures.");
  if (requirePosition && (isTotp ? timestamp : counter) === undefined) {
    throw new Error(`Supply the ${isTotp ? "timestamp" : "counter"} returned by otp_fixture.`);
  }

  const secret = testSecrets[algorithm];
  const issuer = "Quick Auth Test";
  const params = new URLSearchParams({ secret, issuer, algorithm, digits });
  if (isTotp) params.set("period", period);
  else params.set("counter", counter ?? 0);
  const enrollmentUri = `otpauth://${type}/${encodeURIComponent(issuer)}:${fixture}?${params}`;

  const account = await parseOtpauthUri(enrollmentUri);
  const config = { fixture, type, algorithm, digits, secret, enrollmentUri };
  if (!isTotp) return { ...config, ...await generateHotp(account) };

  const now = timestamp ?? Math.floor(Date.now() / 1000);
  const { code, remaining } = await generateTotp(account, now);
  return { ...config, period, timestamp: now, code, expiresAt: now + remaining, secondsRemaining: remaining };
}

function checkObservation(observed, expectedCode) {
  return { ...observed, matchesExpected: observed.code.replaceAll(" ", "") === expectedCode };
}

function toolResult(result) {
  return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] };
}

serveStdio(() => {
  const server = new McpServer({ name: "quick-auth-otp", version: pkg.version });
  const annotations = { readOnlyHint: true, openWorldHint: false };

  server.registerTool("otp_fixture", {
    description: "Get an enrollment URI and expected OTP for a built-in public test fixture. Use it with dedicated test accounts on a website or service.",
    inputSchema: z.strictObject(fixtureFields),
    annotations,
  }, async (input) => toolResult(await generateFixture(input, false)));

  server.registerTool("otp_compare", {
    description: "Compare website and service observations against the same OTP test fixture. Use the timestamp or counter returned by otp_fixture.",
    inputSchema: z.strictObject({ ...fixtureFields, website: observation, service: observation }),
    annotations,
  }, async ({ website, service, ...input }) => {
    const { secret, enrollmentUri, code, ...context } = await generateFixture(input, true);
    const websiteResult = checkObservation(website, code);
    const serviceResult = checkObservation(service, code);
    return toolResult({
      ...context,
      expectedCode: code,
      website: websiteResult,
      service: serviceResult,
      passed: websiteResult.matchesExpected && websiteResult.accepted !== false &&
        serviceResult.matchesExpected && serviceResult.accepted !== false,
    });
  });

  return server;
});
