import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"
import type { ReactNode } from "react"
import { Navigate, useLocation, useSearchParams } from "react-router"
import { z } from "zod"

import {
  FullScreenError,
  FullScreenLoading,
} from "@/components/feedback/full-screen-status"
import { paths } from "@/config/paths"
import { api, ApiError } from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"
import type { MeResponse } from "@/types/api"
import { toSafeRedirect } from "@/utils/safe-redirect"

// Session = HttpOnly cookie set by the API; the web never sees the token.
// `GET /auth/me` is the single source of "who is logged in": null = anonymous.

// --- input schemas (mirror the API's rules in identity-domain, so a 422 is rare)

const MIN_PASSWORD_CHARS = 10
const MAX_PASSWORD_CHARS = 128
const MAX_NAME_CHARS = 100
const MAX_EMAIL_CHARS = 254
// Printable ASCII without spaces, exactly one @ with text on both sides.
const EMAIL_SHAPE = /^[\x21-\x3F\x41-\x7E]+@[\x21-\x3F\x41-\x7E]+$/

/** Characters as the API counts them (Unicode scalars, not UTF-16 units). */
function charCount(value: string): number {
  return Array.from(value).length
}

const emailSchema = z
  .string()
  .trim()
  .min(1, { error: "Informe o e-mail.", abort: true })
  .max(MAX_EMAIL_CHARS, `Use até ${MAX_EMAIL_CHARS} caracteres.`)
  .regex(EMAIL_SHAPE, "E-mail inválido. Use o formato nome@empresa.com.br.")

function nameSchema(blankMessage: string) {
  return z
    .string()
    .trim()
    .min(1, { error: blankMessage, abort: true })
    .refine((value) => !/\p{Cc}/u.test(value), "Use uma linha só, sem quebras.")
    .check((ctx) => {
      const count = charCount(ctx.value)
      if (count <= MAX_NAME_CHARS) return
      ctx.issues.push({
        code: "custom",
        input: ctx.value,
        message: `Use até ${MAX_NAME_CHARS} caracteres (tem ${count}).`,
      })
    })
}

const newPasswordSchema = z.string().check((ctx) => {
  const count = charCount(ctx.value)
  if (count >= MIN_PASSWORD_CHARS && count <= MAX_PASSWORD_CHARS) return
  ctx.issues.push({
    code: "custom",
    input: ctx.value,
    message:
      count < MIN_PASSWORD_CHARS
        ? `A senha precisa de pelo menos ${MIN_PASSWORD_CHARS} caracteres (tem ${count}).`
        : `Use até ${MAX_PASSWORD_CHARS} caracteres (tem ${count}).`,
  })
})

// Login checks only presence: the API answers 401 for every other problem,
// and the form shouldn't hint at the password policy of an existing account.
export const loginInputSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Informe a senha."),
})
export type LoginInput = z.infer<typeof loginInputSchema>

export const signupInputSchema = z.object({
  company_name: nameSchema("Informe o nome da empresa."),
  display_name: nameSchema("Informe seu nome."),
  email: emailSchema,
  password: newPasswordSchema,
})
export type SignupInput = z.infer<typeof signupInputSchema>

export const PASSWORD_RULE_HINT = `Use pelo menos ${MIN_PASSWORD_CHARS} caracteres.`

// --- current user

// Typed against the generated DTO: if the API's MeResponse changes, this
// stops compiling until it matches again.
const meResponseSchema: z.ZodType<MeResponse> = z.object({
  user_id: z.string(),
  tenant_id: z.string(),
  email: z.string(),
  display_name: z.string(),
  company_name: z.string(),
  permissions: z.array(z.string()),
  must_change_password: z.boolean(),
})

/** Logged-in user, or null when there is no valid session (API 401). */
export async function getMe(): Promise<MeResponse | null> {
  try {
    return await api.get("/auth/me", meResponseSchema)
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null
    throw error
  }
}

export function getMeQueryOptions() {
  return queryOptions({
    queryKey: ["auth", "me"],
    queryFn: getMe,
    staleTime: 5 * 60_000,
  })
}

/** @example const { data: me } = useMe() */
export function useMe() {
  return useQuery(getMeQueryOptions())
}

/**
 * The logged-in user, for screens under `ProtectedRoute` (which only renders
 * once the user is known).
 *
 * @example const { display_name } = useUser()
 */
export function useUser(): MeResponse {
  const { data } = useMe()
  if (!data)
    throw new Error(
      "useUser needs a logged-in user: render it under <ProtectedRoute>"
    )
  return data
}

// --- login, signup, logout

/** The API opened a session but the browser didn't keep the cookie. */
export class SessionNotKeptError extends Error {
  constructor() {
    super(
      "logged in, but GET /auth/me answered 401: the browser dropped the session cookie"
    )
    this.name = "SessionNotKeptError"
  }
}

// Signup and login don't return the user: read it, and fail loudly if the
// cookie didn't stick (e.g. a Secure cookie over plain HTTP).
async function refreshMe(queryClient: QueryClient): Promise<MeResponse> {
  const me = await queryClient.fetchQuery({
    ...getMeQueryOptions(),
    staleTime: 0,
  })
  if (me === null) throw new SessionNotKeptError()
  return me
}

export function login(input: LoginInput): Promise<void> {
  return api.post("/auth/login", input)
}

export function signup(input: SignupInput): Promise<void> {
  return api.post("/auth/signup", input)
}

/** A 401 means the session is already gone, which is what logout wants. */
export async function logout(): Promise<void> {
  try {
    await api.post("/auth/logout")
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return
    throw error
  }
}

/**
 * Logs in and loads the user; `GuestRoute` then leaves the login screen.
 *
 * @example const login = useLogin(); login.mutate({ email, password })
 */
export function useLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: LoginInput) => {
      await login(input)
      return refreshMe(queryClient)
    },
  })
}

/** @example useSignup().mutate({ company_name, display_name, email, password }) */
export function useSignup() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: SignupInput) => {
      await signup(input)
      return refreshMe(queryClient)
    },
  })
}

/**
 * Ends the session and drops every cached query, so the next person on this
 * device sees nothing of the previous company. `ProtectedRoute` redirects.
 *
 * @example useLogout().mutate()
 */
export function useLogout() {
  const queryClient = useQueryClient()
  const meKey = getMeQueryOptions().queryKey
  return useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== meKey[0],
      })
      queryClient.setQueryData(meKey, null)
    },
  })
}

// --- route guards (UX only: the API enforces every rule)

/**
 * Renders its children only with a session; otherwise sends to login,
 * remembering where the person was going.
 *
 * @example <ProtectedRoute><Outlet /></ProtectedRoute>
 */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const me = useMe()
  const location = useLocation()
  if (me.isPending) return <FullScreenLoading />
  if (me.isError) {
    return (
      <FullScreenError
        message={apiErrorMessage(me.error)}
        onRetry={() => void me.refetch()}
      />
    )
  }
  if (me.data === null) {
    const target = `${location.pathname}${location.search}`
    return <Navigate to={paths.auth.login.getHref(target)} replace />
  }
  return children
}

/**
 * For login and signup: someone already logged in goes on to `?redirectTo=`
 * (or home). If the session can't be checked, the form still shows.
 *
 * @example <GuestRoute><Outlet /></GuestRoute>
 */
export function GuestRoute({ children }: { children: ReactNode }) {
  const me = useMe()
  const [searchParams] = useSearchParams()
  if (me.isPending) return <FullScreenLoading />
  if (me.data) {
    return (
      <Navigate to={toSafeRedirect(searchParams.get("redirectTo"))} replace />
    )
  }
  return children
}
