const encoder = new TextEncoder();
const iterations = 600_000;

export function toBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

export function fromBase64(value, length) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new TypeError("Invalid Base64 value.");
  }
  const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  if (length !== undefined && bytes.length !== length) throw new RangeError("Invalid Base64 length.");
  return bytes;
}

export function randomBytes(length) {
  return crypto.getRandomValues(new Uint8Array(length));
}

export async function deriveDocumentKey(password, salt, usages) {
  const material = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations, salt },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    usages,
  );
}

export async function sealBytes(plaintext, key, context) {
  const iv = randomBytes(12);
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(context) },
    key,
    plaintext,
  );
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

export function openBytes({ iv, data }, key, context) {
  return crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv, 12), additionalData: encoder.encode(context) },
    key,
    fromBase64(data),
  );
}
