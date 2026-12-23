import { http, HttpResponse, type HttpHandler } from "msw"

import { apiUrl } from "@/testing/api-url"
import type { FakeAuthApi } from "@/testing/fake-auth-api"
import { createHold, problem, type Hold } from "@/testing/fake-http"

// `GET|PATCH /company/settings` (apps/api identity `http/settings.rs`) on
// the session of a `FakeAuthApi`: 401 without a session, any session
// reads, PATCH needs settings.manage (403 with the API's detail), and a
// value other than 1 or 2 is the API's 422. One company: the fake's
// sessions all belong to it.

type Failure = { status: number; detail?: string } | "network"
type Method = "read" | "change"

/**
 * @example
 * const settings = new FakeCompanySettingsApi(api).withUnitsPerRollLabel(2)
 * renderApp("/conta/configuracoes", { api, settings })
 */
export class FakeCompanySettingsApi {
  /** Bodies of every PATCH, in order. */
  readonly changes: unknown[] = []
  private unitsPerRollLabel = 1
  private readonly failures = new Map<Method, Failure>()
  private readonly holds = new Map<Method, Hold>()
  private readonly auth: FakeAuthApi

  constructor(auth: FakeAuthApi) {
    this.auth = auth
  }

  /** What someone with the permission chose before the test. */
  withUnitsPerRollLabel(units: 1 | 2): this {
    this.unitsPerRollLabel = units
    return this
  }

  /** As stored now (what a later read answers). */
  units(): number {
    return this.unitsPerRollLabel
  }

  /** Every later call fails this way until `recover`. */
  failWith(method: Method, failure: Failure): this {
    this.failures.set(method, failure)
    return this
  }

  recover(method: Method): this {
    this.failures.delete(method)
    return this
  }

  /** Holds the next call until the returned function runs. */
  hold(method: Method): () => void {
    const hold = createHold()
    this.holds.set(method, hold)
    return hold.release
  }

  handlers(): HttpHandler[] {
    return [
      http.get(apiUrl("/company/settings"), () =>
        this.handle("read", () => this.read())
      ),
      http.patch(apiUrl("/company/settings"), async ({ request }) => {
        const body: unknown = await request.json().catch(() => null)
        return this.handle("change", () => this.change(body))
      }),
    ]
  }

  private async handle(method: Method, answer: () => Response) {
    const hold = this.holds.get(method)
    this.holds.delete(method)
    await hold?.promise
    const failure = this.failures.get(method)
    if (failure === "network") return HttpResponse.error()
    if (failure) return problem(failure.status, failure.detail ?? "scripted")
    if (!this.auth.sessionUser()) return problem(401, "unauthorized")
    return answer()
  }

  private read(): Response {
    return HttpResponse.json({ units_per_roll_label: this.unitsPerRollLabel })
  }

  // The API's order: permission (extractor), body, then the value.
  private change(body: unknown): Response {
    const me = this.auth.sessionUser()
    if (!me?.permissions.includes("settings.manage"))
      return problem(403, "missing permission: settings.manage")
    this.changes.push(body)
    const value =
      typeof body === "object" &&
      body !== null &&
      "units_per_roll_label" in body
        ? body.units_per_roll_label
        : undefined
    if (value === undefined || value === null) return this.read()
    if (value !== 1 && value !== 2)
      return problem(
        422,
        `units_per_roll_label ${JSON.stringify(value)} is invalid: expected 1 or 2`
      )
    this.unitsPerRollLabel = value
    return this.read()
  }
}
