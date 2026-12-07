import { z } from "zod"

const envSchema = z.object({
  // Same-origin path by default: the Vite dev server proxies it to the API, so
  // the browser never makes a cross-origin call (no CORS, cookie stays first-party).
  VITE_APP_API_URL: z
    .string()
    .regex(/^\/[\w/-]*$/, "expected a same-origin path like /api")
    .default("/api"),
})

export type Env = { apiUrl: string }

/**
 * Validates the `VITE_APP_*` variables and fails fast naming each bad key.
 *
 * @example parseEnv({ VITE_APP_API_URL: "/api" }) // { apiUrl: "/api" }
 */
export function parseEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw)
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join(".")}: ${issue.message}`
    )
    throw new Error(`Invalid environment variables:\n${problems.join("\n")}`)
  }
  return { apiUrl: result.data.VITE_APP_API_URL.replace(/\/$/, "") }
}

export const env: Env = parseEnv(import.meta.env)
