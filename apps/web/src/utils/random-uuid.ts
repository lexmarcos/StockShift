/**
 * A random UUID v4 from `crypto.getRandomValues`. Not `crypto.randomUUID`:
 * browsers only offer that on secure pages, and the app is also opened over
 * plain HTTP on the LAN (CLAUDE.md "API proxy"), where it's undefined.
 *
 * @example randomUuid() // "3b241101-e2bb-4255-8caf-4136c566a962"
 */
export function randomUuid(
  fill: (bytes: Uint8Array<ArrayBuffer>) => void = (bytes) => {
    crypto.getRandomValues(bytes)
  }
): string {
  const bytes = new Uint8Array(16)
  fill(bytes)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"))
  return [
    hex.slice(0, 4).join(""),
    hex.slice(4, 6).join(""),
    hex.slice(6, 8).join(""),
    hex.slice(8, 10).join(""),
    hex.slice(10).join(""),
  ].join("-")
}
