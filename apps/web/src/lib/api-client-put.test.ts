import { HttpResponse } from "msw"
import { describe, expect, it } from "vitest"

import { ScriptedEndpoint } from "@/testing/scripted-endpoint"
import { testServer } from "@/testing/test-server"

import { ApiError, api } from "./api-client"

describe("api.put", () => {
  it("sends JSON with PUT and ignores the answer's body", async () => {
    const endpoint = new ScriptedEndpoint(
      "put",
      "/stores/s1/members"
    ).respondWith(() => HttpResponse.json({ anything: true }))
    testServer.use(endpoint.handler())

    await expect(
      api.put("/stores/s1/members", { user_ids: ["u1"] })
    ).resolves.toBeUndefined()
    const [request] = endpoint.received
    expect(request?.method).toBe("PUT")
    expect(request?.headers.get("Content-Type")).toBe("application/json")
    expect(await request?.json()).toEqual({ user_ids: ["u1"] })
  })

  it("rejects with an ApiError on failure", async () => {
    testServer.use(
      new ScriptedEndpoint("put", "/stores/s1/members")
        .respondWith(() =>
          HttpResponse.json(
            { title: "Not Found", status: 404, detail: "store s1 not found" },
            { status: 404 }
          )
        )
        .handler()
    )

    await expect(api.put("/stores/s1/members", {})).rejects.toBeInstanceOf(
      ApiError
    )
  })
})
