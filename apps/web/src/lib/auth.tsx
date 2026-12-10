import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type FetchStatus,
  type QueryClient,
} from "@tanstack/react-query"
import { createContext, useContext, useEffect, type ReactNode } from "react"
import {
  Navigate,
  useLocation,
  useSearchParams,
  type Location,
} from "react-router"
import { z } from "zod"

import {
  FullScreenError,
  FullScreenLoading,
  FullScreenOffline,
} from "@/components/feedback/full-screen-status"
import { paths } from "@/config/paths"
import { api, ApiError, onUnauthorized } from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"
import { forgetCurrentStore } from "@/lib/current-store-memory"
import { showToast, type Notice, type Notifier } from "@/lib/toasts"
import type { MeResponse } from "@/types/api"
import { toSafeRedirect } from "@/utils/safe-redirect"

// Session = HttpOnly cookie set by the API; the web never sees the token.
// `GET /auth/me` is the single source of "who is logged in": null = anonymous.

// --- input schemas (mirror the API's rules in identity-domain, so a 422 is rare)

export const MIN_PASSWORD_CHARS = 10
export const MAX_PASSWORD_CHARS = 128
const MAX_NAME_CHARS = 100
const MAX_EMAIL_CHARS = 254
// Printable ASCII without spaces, exactly one @ with text on both sides.
const EMAIL_SHAPE = /^[\x21-\x3F\x41-\x7E]+@[\x21-\x3F\x41-\x7E]+$/

/** Characters as the API counts them (Unicode scalars, not UTF-16 units). */
export function charCount(value: string): number {
  return Array.from(value).length
}

export const emailSchema = z
  .string()
  .trim()
  .min(1, { error: "Informe o e-mail.", abort: true })
  .max(MAX_EMAIL_CHARS, `Use até ${MAX_EMAIL_CHARS} caracteres.`)
  .regex(EMAIL_SHAPE, "E-mail inválido. Use o formato nome@empresa.com.br.")

export function nameSchema(blankMessage: string) {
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

/** A password the API's policy accepts: 10–128 characters. */
export const newPasswordSchema = z.string().check((ctx) => {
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

// The user `ProtectedRoute` rendered with. Screens read it from here, never
// from the query: when the session ends (global 401) the cache turns null at
// once, but query observers hear of it a tick later, and a screen that
// re-rendered in that gap for its own reason (state, viewport, a context)
// used to read null and crash. The context only changes when `ProtectedRoute`
// itself re-renders, and by then it renders the redirect instead of them.
const CurrentUserContext = createContext<MeResponse | null>(null)

/**
 * Gives `user` to `useUser` below it. `ProtectedRoute` renders it; tests of a
 * single component may too.
 *
 * @example <CurrentUserProvider user={me}><Screen /></CurrentUserProvider>
 */
export function CurrentUserProvider({
  user,
  children,
}: {
  user: MeResponse
  children: ReactNode
}) {
  return <CurrentUserContext value={user}>{children}</CurrentUserContext>
}

/**
 * The logged-in user, for screens under `ProtectedRoute`. Never null there,
 * by construction: it comes from the guard, not from the session query.
 *
 * @example const { display_name } = useUser()
 */
export function useUser(): MeResponse {
  const user = useContext(CurrentUserContext)
  if (user === null)
    throw new Error(
      "useUser needs a logged-in user: render it under <ProtectedRoute>"
    )
  return user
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
/**
 * Reads `/auth/me` again, skipping the cache; throws `SessionNotKeptError`
 * when there's no session.
 *
 * @example await refreshMe(queryClient)
 */
export async function refreshMe(queryClient: QueryClient): Promise<MeResponse> {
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
    await api.post("/auth/logout", undefined, { ownsUnauthorized: true })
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
      return loadMeAfterLogin(queryClient)
    },
  })
}

/**
 * `refreshMe` for a login: each login asks again which store she is in
 * (with two or more), so the device's choice is forgotten before the
 * cache announces the user, never after the shell has read it.
 */
async function loadMeAfterLogin(queryClient: QueryClient): Promise<MeResponse> {
  const me = await getMe()
  if (me === null) throw new SessionNotKeptError()
  forgetCurrentStore(me.user_id)
  queryClient.setQueryData(getMeQueryOptions().queryKey, me)
  return me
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
  return useMutation({
    mutationFn: logout,
    onSuccess: () => forgetSession(queryClient),
  })
}

/** Drops every cached query and marks the visitor anonymous. */
function forgetSession(queryClient: QueryClient): void {
  const meKey = getMeQueryOptions().queryKey
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] !== meKey[0],
  })
  queryClient.setQueryData(meKey, null)
}

// --- session ended elsewhere (expired, revoked, password changed on another device)

export const SESSION_ENDED_NOTICE: Notice = {
  id: "session-ended",
  tone: "warning",
  title: "Sua sessão terminou. Entre de novo.",
}

/**
 * Reaction to an API 401: if a user was logged in, forget the session and
 * say so; `ProtectedRoute` then sends them to login with `redirectTo`.
 * Without a known user (first `/auth/me` check, a wrong password on login)
 * nothing ended, so nothing happens — which also makes repeats and
 * redirect loops impossible.
 *
 * @example endExpiredSession(queryClient, toastManager)
 */
export function endExpiredSession(
  queryClient: QueryClient,
  notifier: Notifier
): void {
  if (!queryClient.getQueryData(getMeQueryOptions().queryKey)) return
  forgetSession(queryClient)
  showToast(notifier, SESSION_ENDED_NOTICE)
}

/**
 * Connects every API 401 to `endExpiredSession`. Rendered once, by
 * `AppProvider`.
 *
 * @example <SessionExpiryWatcher notifier={toastManager} />
 */
export function SessionExpiryWatcher({ notifier }: { notifier: Notifier }) {
  const queryClient = useQueryClient()
  useEffect(
    () => onUnauthorized(() => endExpiredSession(queryClient, notifier)),
    [queryClient, notifier]
  )
  return null
}

// --- route guards (UX only: the API enforces every rule)

/**
 * Where `ProtectedRoute` must send this visitor instead of rendering, or
 * null to render: login without a session, the password screen while a
 * password change is pending (except on that screen). Both remember the page.
 *
 * @example protectedRedirect(null, location) // "/entrar?redirectTo=%2Festoque"
 */
export function protectedRedirect(
  me: MeResponse | null,
  location: Pick<Location, "pathname" | "search">
): string | null {
  const target = `${location.pathname}${location.search}`
  if (me === null) return paths.auth.login.getHref(target)
  const onPasswordScreen = location.pathname === paths.account.password.path
  if (me.must_change_password && !onPasswordScreen) {
    return paths.account.password.getHref(target)
  }
  return null
}

// TanStack pauses queries while the browser is offline (the installed app
// opened without signal: the service worker served the shell, the session
// check can't run). Say so instead of spinning; the check resumes by itself
// when the connection returns.
function SessionPending({ fetchStatus }: { fetchStatus: FetchStatus }) {
  if (fetchStatus === "paused") return <FullScreenOffline />
  return <FullScreenLoading />
}

/**
 * Renders its children only with a session; otherwise sends to login,
 * remembering where the person was going. A user with a pending password
 * change only reaches the password screen (logout stays available there).
 *
 * @example <ProtectedRoute><Outlet /></ProtectedRoute>
 */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const me = useMe()
  const location = useLocation()
  if (me.isPending) return <SessionPending fetchStatus={me.fetchStatus} />
  if (me.isError) {
    return (
      <FullScreenError
        message={apiErrorMessage(me.error)}
        onRetry={() => void me.refetch()}
      />
    )
  }
  const redirect = protectedRedirect(me.data, location)
  if (redirect !== null || me.data === null)
    return <Navigate to={redirect ?? paths.auth.login.getHref()} replace />
  return <CurrentUserProvider user={me.data}>{children}</CurrentUserProvider>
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
  if (me.isPending) return <SessionPending fetchStatus={me.fetchStatus} />
  if (me.data) {
    // `Navigate` renders nothing while the next page's chunks load (the
    // signed-in shell among them): keep the spinner up instead of a blank page.
    return (
      <>
        <Navigate to={toSafeRedirect(searchParams.get("redirectTo"))} replace />
        <FullScreenLoading />
      </>
    )
  }
  return children
}
