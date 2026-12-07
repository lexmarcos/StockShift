import { env } from "@/config/env"

/**
 * Absolute URL of an API path as the app requests it, for MSW handlers.
 *
 * @example apiUrl("/auth/me") // "http://localhost:3000/api/auth/me"
 */
export function apiUrl(path: string): string {
  return new URL(`${env.apiUrl}${path}`, window.location.origin).href
}
