import { http, HttpResponse, type HttpHandler } from "msw"

import { apiUrl } from "@/testing/api-url"
import type { FakeAuthApi } from "@/testing/fake-auth-api"
import { sniffImage } from "@/testing/fake-catalog-product-routes"
import { createHold, problem, type Hold } from "@/testing/fake-http"
import type { CompanyLogo } from "@/types/api"

// `GET|PATCH /company/settings` and `POST|DELETE /company/logo` (apps/api
// identity `http/settings.rs`, `http/logo.rs`) on
// the session of a `FakeAuthApi`: 401 without a session, any session
// reads, PATCH needs settings.manage (403 with the API's detail), and a
// value other than 1 or 2 is the API's 422. A logo is a JPEG or PNG by its
// bytes (415), at most 2 MB (413); jsdom fetches no image, so its bytes
// aren't served. One company: the fake's
// sessions all belong to it.

type Failure = { status: number; detail?: string } | "network"
type Method = "read" | "change" | "sendLogo" | "removeLogo"

const MAX_LOGO_BYTES = 2 * 1024 * 1024

/**
 * @example
 * const settings = new FakeCompanySettingsApi(api).withUnitsPerRollLabel(2)
 * renderApp("/conta/configuracoes", { api, settings })
 */
export class FakeCompanySettingsApi {
  /** Bodies of every PATCH, in order. */
  readonly changes: unknown[] = []
  /** The current logo, as the settings carry it. */
  logo: CompanyLogo | null = null
  private logosSent = 0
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

  /** The logo someone sent before the test. */
  withLogo(
    size: { width: number; height: number } = { width: 600, height: 200 }
  ): this {
    this.storeLogo("image/png", size)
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
      http.post(apiUrl("/company/logo"), async ({ request }) => {
        const file = (await request.formData()).get("file")
        if (!file || typeof file === "string")
          return problem(422, "multipart field `file` is missing")
        const bytes = new Uint8Array(await file.arrayBuffer())
        return this.handle("sendLogo", () => this.sendLogo(bytes))
      }),
      http.delete(apiUrl("/company/logo"), () =>
        this.handle("removeLogo", () => this.removeLogo())
      ),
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
    return HttpResponse.json({
      units_per_roll_label: this.unitsPerRollLabel,
      logo: this.logo,
    })
  }

  private storeLogo(type: string, size: { width: number; height: number }) {
    this.logosSent += 1
    const id = `logo-${this.logosSent}`
    this.logo = { id, url: `/company/logo/${id}`, content_type: type, ...size }
  }

  private refusesChanges(): Response | null {
    return this.auth.sessionUser()?.permissions.includes("settings.manage")
      ? null
      : problem(403, "missing permission: settings.manage")
  }

  private sendLogo(bytes: Uint8Array): Response {
    const refusal = this.refusesChanges()
    if (refusal) return refusal
    if (bytes.length > MAX_LOGO_BYTES)
      return problem(413, `logo is invalid: got ${bytes.length}`)
    const type = sniffImage(bytes)
    if (type !== "image/png" && type !== "image/jpeg")
      return problem(415, "expected a JPEG or PNG image")
    this.storeLogo(type, { width: 600, height: 200 })
    return this.read()
  }

  private removeLogo(): Response {
    const refusal = this.refusesChanges()
    if (refusal) return refusal
    this.logo = null
    return new HttpResponse(null, { status: 204 })
  }

  // The API's order: permission (extractor), body, then the value.
  private change(body: unknown): Response {
    const refusal = this.refusesChanges()
    if (refusal) return refusal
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
