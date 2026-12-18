// UUIDv7 (RFC 9562): a 48-bit millisecond timestamp followed by random bits, so ids sort by
// creation time. Workout ids are client-generated at Start (decision 7), which is what makes
// a retried PUT idempotent. The caller supplies time and randomness; core never reads either.

/**
 * @param {number} nowMs Unix time in milliseconds.
 * @param {ArrayLike<number>} randomBytes16 16 random bytes; only the bits not fixed by the format are used.
 * @returns {string} Lowercase hyphenated UUID, version 7, variant 10xx.
 */
export function uuidv7(nowMs, randomBytes16) {
  if (randomBytes16.length < 16) throw new RangeError("uuidv7 needs 16 random bytes");
  const bytes = new Uint8Array(16);
  // `>>` and `&` are 32-bit in JS, so the 48-bit timestamp is split with division instead.
  let ms = Math.max(0, Math.floor(nowMs)) % 2 ** 48;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  for (let i = 6; i < 16; i++) bytes[i] = (randomBytes16[i] ?? 0) & 0xff;
  bytes[6] = 0x70 | (bytes[6] & 0x0f);
  bytes[8] = 0x80 | (bytes[8] & 0x3f);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
