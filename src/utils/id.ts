/**
 * Edge-compatible (Web Crypto) chronological ULID & opaque token generators.
 * Zero Node-only dependencies so Cloudflare Workers and Node.js share identical IDs.
 */

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function newUlid(nowMs = Date.now()): string {
  let time = nowMs;
  let timeChars = "";
  for (let i = 0; i < 10; i++) {
    timeChars = CROCKFORD[time % 32]! + timeChars;
    time = Math.floor(time / 32);
  }

  const rand = new Uint8Array(16);
  crypto.getRandomValues(rand);
  let randChars = "";
  for (let i = 0; i < 16; i++) {
    randChars += CROCKFORD[rand[i]! % 32]!;
  }
  return `${timeChars}${randChars}`;
}

export function newToken(length = 24): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i]! % alphabet.length]!;
  }
  return out;
}
