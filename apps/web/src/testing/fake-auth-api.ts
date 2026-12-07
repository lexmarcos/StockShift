import { http, HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { apiUrl } from "@/testing/api-url"
import type {
  ChangePasswordRequest,
  LoginRequest,
  MeResponse,
  SignupRequest,
} from "@/types/api"

// What the fake accepts; a body the real API would reject with 422 fails the test.
const loginBody: z.ZodType<LoginRequest> = z.object({
  email: z.string(),
  password: z.string(),
})
const signupBody: z.ZodType<SignupRequest> = z.object({
  company_name: z.string(),
  display_name: z.string(),
  email: z.string(),
  password: z.string(),
})
const changePasswordBody: z.ZodType<ChangePasswordRequest> = z.object({
  current_password: z.string(),
  new_password: z.string(),
})

export type AuthRoute = "signup" | "login" | "logout" | "me" | "password"

/** A scripted failure: an API error answer, or no answer at all. */
export type AuthFailure =
  | { status: number; detail?: string; headers?: Record<string, string> }
  | "network"

type Account = { password: string; me: MeResponse }

/** The API's password policy check (identity-domain), with its 422 detail. */
function policyViolation(password: string): string | null {
  const count = Array.from(password).length
  if (count >= 10 && count <= 128) return null
  return `password has ${count} characters, expected 10 to 128`
}

/** Pending request the test releases by hand, to observe loading states. */
type Hold = { release: () => void; promise: Promise<void> }

const notYetReleasable = () => {
  throw new Error("FakeAuthApi hold released before its promise existed")
}

function createHold(): Hold {
  let release: () => void = notYetReleasable
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { release, promise }
}

function problem(
  status: number,
  detail: string,
  headers: Record<string, string> = {}
) {
  return HttpResponse.json(
    { title: "Error", status, detail },
    {
      status,
      headers: { "Content-Type": "application/problem+json", ...headers },
    }
  )
}

/**
 * In-memory stand-in for the API's /auth routes, behaving like the real one
 * (one session, 401 without it, 409 on a taken e-mail) unless a test scripts
 * a failure. Sessions are tracked here, not in cookies: jsdom's fetch has no
 * cookie jar.
 *
 * @example
 * const api = new FakeAuthApi().withAccount({ email: "ana@acme.com", password: "senha-forte-1" })
 * api.failWith("login", { status: 429, headers: { "Retry-After": "900" } })
 */
export class FakeAuthApi {
  readonly requests: Array<{ route: AuthRoute; body: unknown }> = []
  private readonly accounts = new Map<string, Account>()
  private readonly failures = new Map<AuthRoute, AuthFailure>()
  private readonly holds = new Map<AuthRoute, Hold>()
  private session: MeResponse | null = null
  private keepsSessions = true

  withAccount(
    input: { email: string; password: string } & Partial<MeResponse>
  ): this {
    const me: MeResponse = {
      user_id: "6f1c2a52-4f3e-4a59-9d8e-1b2c3d4e5f60",
      tenant_id: "0b7d3e21-8c4a-4f6e-a1b2-c3d4e5f60718",
      display_name: "Ana Souza",
      company_name: "Acme Distribuidora",
      permissions: ["stock.read"],
      must_change_password: false,
      ...input,
    }
    this.accounts.set(input.email, { password: input.password, me })
    return this
  }

  loggedInAs(email: string): this {
    this.session = this.account(email).me
    return this
  }

  /** Every later call to `route` fails this way until `recover`. */
  failWith(route: AuthRoute, failure: AuthFailure): this {
    this.failures.set(route, failure)
    return this
  }

  recover(route: AuthRoute): this {
    this.failures.delete(route)
    return this
  }

  /** The session ends on the server (expired, revoked): the next call gets 401. */
  endSession(): this {
    this.session = null
    return this
  }

  /** Login/signup succeed but no session survives (browser dropped the cookie). */
  dropSessions(): this {
    this.keepsSessions = false
    return this
  }

  /** Holds the next `route` call until the returned function runs. */
  hold(route: AuthRoute): () => void {
    const hold = createHold()
    this.holds.set(route, hold)
    return hold.release
  }

  handlers(): HttpHandler[] {
    return [
      http.post(apiUrl("/auth/login"), ({ request }) =>
        this.handle("login", request, (body) => this.login(body))
      ),
      http.post(apiUrl("/auth/signup"), ({ request }) =>
        this.handle("signup", request, (body) => this.signup(body))
      ),
      http.post(apiUrl("/auth/logout"), ({ request }) =>
        this.handle("logout", request, () => this.logout())
      ),
      http.post(apiUrl("/auth/password"), ({ request }) =>
        this.handle("password", request, (body) => this.changePassword(body))
      ),
      http.get(apiUrl("/auth/me"), ({ request }) =>
        this.handle("me", request, () => this.me())
      ),
    ]
  }

  private async handle(
    route: AuthRoute,
    request: Request,
    answer: (body: unknown) => Response
  ) {
    const body: unknown =
      request.method === "POST" ? await request.json().catch(() => null) : null
    this.requests.push({ route, body })
    const hold = this.holds.get(route)
    this.holds.delete(route)
    await hold?.promise
    const failure = this.failures.get(route)
    if (failure === "network") return HttpResponse.error()
    if (failure)
      return problem(
        failure.status,
        failure.detail ?? "scripted failure",
        failure.headers
      )
    return answer(body)
  }

  private login(body: unknown): Response {
    const { email, password } = loginBody.parse(body)
    const account = this.accounts.get(email)
    if (account?.password !== password)
      return problem(401, "invalid email or password")
    this.openSession(account.me)
    return new HttpResponse(null, { status: 204 })
  }

  private signup(body: unknown): Response {
    const input = signupBody.parse(body)
    if (this.accounts.has(input.email))
      return problem(409, "email already registered")
    this.withAccount(input)
    this.openSession(this.account(input.email).me)
    return new HttpResponse(null, { status: 201 })
  }

  private logout(): Response {
    if (this.session === null) return problem(401, "authentication required")
    this.session = null
    return new HttpResponse(null, { status: 204 })
  }

  // Same checks in the same order as the API (change_password.rs), with its
  // 422 details, so the screen's mapping is tested against real strings.
  private changePassword(body: unknown): Response {
    if (this.session === null) return problem(401, "authentication required")
    const input = changePasswordBody.parse(body)
    const account = this.account(this.session.email)
    const policy = policyViolation(input.new_password)
    if (policy !== null) return problem(422, `new_password: ${policy}`)
    if (input.current_password === input.new_password)
      return problem(422, "new_password must differ from current_password")
    if (account.password !== input.current_password)
      return problem(422, "current_password is incorrect")
    account.password = input.new_password
    account.me = { ...account.me, must_change_password: false }
    this.session = account.me
    return new HttpResponse(null, { status: 204 })
  }

  private me(): Response {
    if (this.session === null) return problem(401, "authentication required")
    return HttpResponse.json(this.session)
  }

  private openSession(me: MeResponse) {
    if (this.keepsSessions) this.session = me
  }

  private account(email: string): Account {
    const account = this.accounts.get(email)
    if (!account)
      throw new Error(
        `FakeAuthApi has no account ${email}; add it with withAccount()`
      )
    return account
  }
}
