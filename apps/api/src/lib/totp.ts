import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/=+$/, "").replace(/\s+/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) throw new Error("Secret TOTP bukan base32 yang valid.");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function currentTotpStep(now = Date.now()): number {
  return Math.floor(now / 1000 / TOTP_PERIOD_SECONDS);
}

export function totpCode(secret: string, step: number, digits = TOTP_DIGITS): string {
  const key = base32Decode(secret);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/**
 * Verifikasi kode TOTP 6 digit dengan toleransi satu langkah sebelum/sesudah.
 * Mengembalikan step yang cocok, atau null. Step yang sudah pernah dipakai ditolak (replay).
 */
export function verifyTotp(
  secret: string,
  code: string,
  options: { window?: number; lastUsedStep?: number | null; now?: number } = {},
): number | null {
  const token = code.trim();
  if (!/^\d{6}$/.test(token)) return null;
  const window = options.window ?? 1;
  const lastUsed = options.lastUsedStep ?? null;
  const current = currentTotpStep(options.now);
  const candidate = Buffer.from(token);
  for (let step = current - window; step <= current + window; step += 1) {
    if (step < 0) continue;
    if (lastUsed !== null && step <= lastUsed) continue;
    const expected = Buffer.from(totpCode(secret, step));
    if (expected.length === candidate.length && timingSafeEqual(expected, candidate)) return step;
  }
  return null;
}

export function buildOtpauthUrl(secret: string, accountEmail: string, issuer = "Pusara"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountEmail)}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  while (codes.length < count) {
    const groups: string[] = [];
    for (let g = 0; g < 2; g += 1) {
      let part = "";
      for (let i = 0; i < 4; i += 1) part += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
      groups.push(part);
    }
    codes.push(groups.join("-"));
  }
  return codes;
}

export function normalizeRecoveryCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function recoveryCodeMatches(input: string, stored: string): boolean {
  const a = Buffer.from(normalizeRecoveryCode(input));
  const b = Buffer.from(normalizeRecoveryCode(stored));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}
