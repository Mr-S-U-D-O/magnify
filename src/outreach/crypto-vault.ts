/**
 * Edge-compatible Web Crypto AES-256-GCM credential vault for Gmail OAuth2 tokens.
 * Format: `v1:<iv_base64>:<ciphertext_and_tag_base64>`.
 */

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function importAesKey(keyHexOrB64: string): Promise<CryptoKey> {
  const trimmed = keyHexOrB64.trim();
  let rawBytes: Uint8Array<ArrayBuffer>;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    const buf = new ArrayBuffer(32);
    rawBytes = new Uint8Array(buf);
    for (let i = 0; i < 32; i++) {
      rawBytes[i] = Number.parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
    }
  } else {
    const decoded = fromBase64(trimmed);
    if (decoded.byteLength !== 32) {
      throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes (64 hex chars or base64)");
    }
    rawBytes = decoded;
  }
  return crypto.subtle.importKey("raw", rawBytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptSecret(plaintext: string, keyHexOrB64: string): Promise<string> {
  const key = await importAesKey(keyHexOrB64);
  const ivBuf = new ArrayBuffer(12);
  const iv = new Uint8Array(ivBuf);
  crypto.getRandomValues(iv);
  const data = new TextEncoder().encode(plaintext);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  return `v1:${toBase64(iv)}:${toBase64(new Uint8Array(cipher))}`;
}

export async function decryptSecret(ciphertext: string, keyHexOrB64: string): Promise<string> {
  const parts = ciphertext.split(":");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new Error("Unsupported ciphertext format");
  }
  const key = await importAesKey(keyHexOrB64);
  const iv = fromBase64(parts[1]!);
  const data = fromBase64(parts[2]!);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  return new TextDecoder().decode(plain);
}
