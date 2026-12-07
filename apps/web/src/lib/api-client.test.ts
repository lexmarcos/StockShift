import { HttpResponse } from "msw"
import { describe, expect, it } from "vitest"
import { z } from "zod"

import { ScriptedEndpoint } from "@/testing/scripted-endpoint"
import { testServer } from "@/testing/test-server"

import {
  ApiError,
  NetworkError,
  UnexpectedResponseError,
  api,
  onUnauthorized,
  parseRetryAfter,
} from "./api-client"

const thing = z.object({ name: z.string() })

function serve(endpoint: ScriptedEndpoint): ScriptedEndpoint {
  testServer.use(endpoint.handler())
  return endpoint
}

describe("api.get", () => {
  it("returns the body parsed by its schema", async () => {
    serve(
      new ScriptedEndpoint("get", "/things/1").respondWith(() =>
        HttpResponse.json({ name: "Lote 7" })
      )
    )

    await expect(api.get("/things/1", thing)).resolves.toEqual({
      name: "Lote 7",
    })
  })

  it("rejects a body that breaks the contract", async () => {
    serve(
      new ScriptedEndpoint("get", "/things/1").respondWith(() =>
        HttpResponse.json({ nome: 1 })
      )
    )

    await expect(api.get("/things/1", thing)).rejects.toBeInstanceOf(
      UnexpectedResponseError
    )
  })

  it("turns a problem+json answer into an ApiError", async () => {
    serve(
      new ScriptedEndpoint("get", "/things/1").respondWith(() =>
        HttpResponse.json(
          {
            title: "Too Many Requests",
            status: 429,
            detail: "too many attempts, retry in 900 s",
          },
          { status: 429, headers: { "Retry-After": "900" } }
        )
      )
    )

    const error = await api
      .get("/things/1", thing)
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 429,
      detail: "too many attempts, retry in 900 s",
      retryAfterSeconds: 900,
    })
  })

  it("keeps the status when the error body isn't problem+json", async () => {
    serve(
      new ScriptedEndpoint("get", "/things/1").respondWith(
        () =>
          new HttpResponse("proxy down", {
            status: 502,
            statusText: "Bad Gateway",
          })
      )
    )

    await expect(api.get("/things/1", thing)).rejects.toMatchObject({
      status: 502,
      detail: "Bad Gateway",
    })
  })

  it("reports a request that got no answer as a NetworkError", async () => {
    serve(
      new ScriptedEndpoint("get", "/things/1").respondWith(() =>
        HttpResponse.error()
      )
    )

    await expect(api.get("/things/1", thing)).rejects.toBeInstanceOf(
      NetworkError
    )
  })
})

describe("api.post", () => {
  it("sends JSON to the same-origin /api path and accepts an empty answer", async () => {
    const endpoint = serve(new ScriptedEndpoint("post", "/auth/login"))

    await expect(
      api.post("/auth/login", { email: "ana@acme.com" })
    ).resolves.toBeUndefined()

    const [request] = endpoint.received
    expect(new URL(request?.url ?? "").pathname).toBe("/api/auth/login")
    expect(request?.headers.get("Content-Type")).toBe("application/json")
    await expect(request?.json()).resolves.toEqual({ email: "ana@acme.com" })
  })

  it("sends no body or Content-Type when there is nothing to send", async () => {
    const endpoint = serve(new ScriptedEndpoint("post", "/auth/logout"))

    await api.post("/auth/logout")

    expect(endpoint.received[0]?.headers.get("Content-Type")).toBeNull()
  })
})

describe("parseRetryAfter", () => {
  const now = new Date("2026-12-06T12:00:00Z")

  it.each([
    ["900", 900],
    [" 60 ", 60],
    ["Sun, 06 Dec 2026 12:02:00 GMT", 120],
    ["Sun, 06 Dec 2026 11:00:00 GMT", 0],
    ["soon", null],
    ["", null],
    [null, null],
  ])("%s → %s", (header, seconds) => {
    expect(parseRetryAfter(header, now)).toBe(seconds)
  })
})

function unauthorized() {
  return HttpResponse.json(
    { title: "Unauthorized", status: 401, detail: "authentication required" },
    { status: 401 }
  )
}

describe("onUnauthorized", () => {
  it("hears every 401 before the request rejects, with its path", async () => {
    serve(new ScriptedEndpoint("get", "/things/1").respondWith(unauthorized))
    const heard: string[] = []
    const stop = onUnauthorized((path) => heard.push(path))

    await expect(api.get("/things/1", thing)).rejects.toMatchObject({
      status: 401,
    })
    stop()

    expect(heard).toEqual(["/things/1"])
  })

  it("stays quiet for other statuses, calls that own their 401, and after unsubscribing", async () => {
    serve(
      new ScriptedEndpoint("post", "/auth/logout").respondWith(unauthorized)
    )
    serve(
      new ScriptedEndpoint("get", "/things/1").respondWith(() =>
        HttpResponse.json({ detail: "forbidden" }, { status: 403 })
      )
    )
    const heard: string[] = []
    const stop = onUnauthorized((path) => heard.push(path))

    await api.get("/things/1", thing).catch(() => undefined)
    await api
      .post("/auth/logout", undefined, { ownsUnauthorized: true })
      .catch(() => undefined)
    stop()
    await api.post("/auth/logout").catch(() => undefined)

    expect(heard).toEqual([])
  })
})
