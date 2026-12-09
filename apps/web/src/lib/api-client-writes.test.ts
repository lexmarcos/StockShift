import { HttpResponse } from "msw"
import { describe, expect, it } from "vitest"
import { z } from "zod"

import { ScriptedEndpoint } from "@/testing/scripted-endpoint"
import { testServer } from "@/testing/test-server"

import { ApiError, UnexpectedResponseError, api } from "./api-client"

const thing = z.object({ name: z.string() })

function serve(endpoint: ScriptedEndpoint): ScriptedEndpoint {
  testServer.use(endpoint.handler())
  return endpoint
}

describe("api.postFor", () => {
  it("sends JSON and returns the body parsed by its schema", async () => {
    const endpoint = serve(
      new ScriptedEndpoint("post", "/things").respondWith(() =>
        HttpResponse.json({ name: "Lote 7" }, { status: 201 })
      )
    )

    await expect(
      api.postFor("/things", { name: "Lote 7" }, thing)
    ).resolves.toEqual({ name: "Lote 7" })
    const [request] = endpoint.received
    expect(request?.headers.get("Content-Type")).toBe("application/json")
    expect(await request?.json()).toEqual({ name: "Lote 7" })
  })

  it("rejects a body that breaks the contract", async () => {
    serve(
      new ScriptedEndpoint("post", "/things").respondWith(() =>
        HttpResponse.json({ nome: 1 }, { status: 201 })
      )
    )

    await expect(api.postFor("/things", {}, thing)).rejects.toBeInstanceOf(
      UnexpectedResponseError
    )
  })
})

describe("api.patch", () => {
  it("sends a PATCH and parses the answer", async () => {
    const endpoint = serve(
      new ScriptedEndpoint("patch", "/things/1").respondWith(() =>
        HttpResponse.json({ name: "Lote 8" })
      )
    )

    await expect(
      api.patch("/things/1", { name: "Lote 8" }, thing)
    ).resolves.toEqual({ name: "Lote 8" })
    expect(endpoint.received[0]?.method).toBe("PATCH")
  })

  it("turns an error answer into an ApiError", async () => {
    serve(
      new ScriptedEndpoint("patch", "/things/1").respondWith(() =>
        HttpResponse.json(
          { title: "Conflict", status: 409, detail: "name taken" },
          { status: 409 }
        )
      )
    )

    await expect(api.patch("/things/1", {}, thing)).rejects.toMatchObject({
      status: 409,
      detail: "name taken",
    })
  })
})

describe("api.delete", () => {
  it("sends a DELETE without a body", async () => {
    const endpoint = serve(new ScriptedEndpoint("delete", "/things/1"))

    await expect(api.delete("/things/1")).resolves.toBeUndefined()
    expect(endpoint.received[0]?.method).toBe("DELETE")
    expect(await endpoint.received[0]?.text()).toBe("")
  })

  it("rejects with an ApiError on failure", async () => {
    serve(
      new ScriptedEndpoint("delete", "/things/1").respondWith(() =>
        HttpResponse.json(
          { title: "Not Found", status: 404, detail: "role 1 not found" },
          { status: 404 }
        )
      )
    )

    await expect(api.delete("/things/1")).rejects.toBeInstanceOf(ApiError)
  })
})
