// Snowflake key-pair JWT signing for the read-only archive backend.
//
// Snowflake key-pair authentication uses a short-lived RS256 JWT:
//   iss = ACCOUNT.USER.SHA256:<public key fingerprint>
//   sub = ACCOUNT.USER
// The private key never leaves the hosting platform secret store. This
// module only signs; it does not store, log, or return the key anywhere.

function base64UrlEncode(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToDer(privateKeyPem) {
  // Platform secrets sometimes store PEM newlines as literal \n sequences.
  const normalized = String(privateKeyPem).replace(/\\n/g, "\n");
  const body = normalized
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  if (!body) throw new TypeError("privateKeyPem is empty");
  const binary = atob(body);
  const der = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) der[i] = binary.charCodeAt(i);
  return der;
}

export async function signSnowflakeJwt({
  account,
  user,
  fingerprint,
  privateKeyPem,
  nowSeconds = Math.floor(Date.now() / 1000),
} = {}) {
  const accountName = String(account || "").trim().toUpperCase();
  const userName = String(user || "").trim().toUpperCase();
  const fingerprintValue = String(fingerprint || "")
    .trim()
    .replace(/^SHA256:/i, "");
  if (!accountName || !userName || !fingerprintValue || !privateKeyPem) {
    throw new TypeError("account, user, fingerprint, and privateKeyPem are required");
  }
  if (!Number.isFinite(nowSeconds)) throw new TypeError("nowSeconds must be a number");

  const iat = Math.floor(nowSeconds);
  const header = { alg: "RS256", typ: "JWT" };
  const claims = {
    iss: `${accountName}.${userName}.SHA256:${fingerprintValue}`,
    sub: `${accountName}.${userName}`,
    iat,
    exp: iat + 3600,
  };
  const encoder = new TextEncoder();
  const signingInput =
    `${base64UrlEncode(encoder.encode(JSON.stringify(header)))}.` +
    base64UrlEncode(encoder.encode(JSON.stringify(claims)));

  const key = await globalThis.crypto.subtle.importKey(
    "pkcs8",
    pemToDer(privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await globalThis.crypto.subtle.sign(
    { name: "RSASSA-PKCS1-v1_5" },
    key,
    encoder.encode(signingInput),
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}
