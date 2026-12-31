// Key-pair JWT tests. The key pair is generated inside the test run with
// WebCrypto, so no real credential is needed or stored here.
const { test } = require("node:test");
const assert = require("node:assert/strict");

function base64UrlDecode(segment) {
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

function derToPem(der) {
  const base64 = Buffer.from(der).toString("base64");
  const lines = base64.match(/.{1,64}/g).join("\n");
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----\n`;
}

test("signSnowflakeJwt produces a verifiable RS256 token with Snowflake claims", async () => {
  const { signSnowflakeJwt } = await import("../lib/snowflake-jwt.js");
  const keyPair = await globalThis.crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = await globalThis.crypto.subtle.exportKey("pkcs8", keyPair.privateKey);

  const token = await signSnowflakeJwt({
    account: "ynsadkb-re40689",
    user: "archive_backend_reader",
    fingerprint: "SHA256:abcDEF123+/=",
    privateKeyPem: derToPem(pkcs8),
    nowSeconds: 1798761600,
  });

  const segments = token.split(".");
  assert.equal(segments.length, 3);
  for (const segment of segments) {
    assert.match(segment, /^[A-Za-z0-9_-]+$/, "base64url without padding");
  }

  const header = JSON.parse(base64UrlDecode(segments[0]).toString("utf8"));
  assert.deepEqual(header, { alg: "RS256", typ: "JWT" });

  const claims = JSON.parse(base64UrlDecode(segments[1]).toString("utf8"));
  assert.equal(claims.iss, "YNSADKB-RE40689.ARCHIVE_BACKEND_READER.SHA256:abcDEF123+/=");
  assert.equal(claims.sub, "YNSADKB-RE40689.ARCHIVE_BACKEND_READER");
  assert.equal(claims.iat, 1798761600);
  assert.equal(claims.exp, 1798761600 + 3600);

  const valid = await globalThis.crypto.subtle.verify(
    { name: "RSASSA-PKCS1-v1_5" },
    keyPair.publicKey,
    base64UrlDecode(segments[2]),
    new TextEncoder().encode(`${segments[0]}.${segments[1]}`),
  );
  assert.equal(valid, true);
});

test("signSnowflakeJwt rejects incomplete input", async () => {
  const { signSnowflakeJwt } = await import("../lib/snowflake-jwt.js");
  await assert.rejects(
    signSnowflakeJwt({ account: "acct", user: "reader", fingerprint: "", privateKeyPem: "x" }),
    TypeError,
  );
});
