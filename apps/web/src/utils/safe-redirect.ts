/**
 * Where to go after logging in, taken from `?redirectTo=`. Only paths inside
 * this app are allowed, so a crafted link can't send people to another site
 * (`//evil.test`, `https://…`, `/\evil.test`).
 *
 * @example toSafeRedirect("/estoque?lote=7") // "/estoque?lote=7"
 * @example toSafeRedirect("https://evil.test") // "/"
 */
export function toSafeRedirect(raw: string | null | undefined): string {
  if (!raw?.startsWith("/")) return "/"
  if (raw.startsWith("//") || raw.startsWith("/\\")) return "/"
  return raw
}
