import { env } from "@/config/env"
import type { CompanyLogo } from "@/types/api"

/**
 * Where the browser fetches the company's logo: the API's `url` behind the
 * same-origin prefix, with the session cookie. Each logo sent has another
 * address, so the browser's cache never shows the one before.
 *
 * @example companyLogoSrc(logo) // "/api/company/logo/0198…"
 */
export function companyLogoSrc(logo: Pick<CompanyLogo, "url">): string {
  return `${env.apiUrl}${logo.url}`
}
