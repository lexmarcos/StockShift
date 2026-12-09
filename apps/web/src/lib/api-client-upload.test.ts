import { HttpResponse } from "msw"
import { describe, expect, it } from "vitest"
import { z } from "zod"

import { ScriptedEndpoint } from "@/testing/scripted-endpoint"
import { testServer } from "@/testing/test-server"

import { api } from "./api-client"

const stored = z.object({ size: z.number() })

describe("api.upload", () => {
  it("sends multipart with the browser's boundary and parses the answer", async () => {
    const endpoint = new ScriptedEndpoint("post", "/photos").respondWith(() =>
      HttpResponse.json({ size: 3 }, { status: 201 })
    )
    testServer.use(endpoint.handler())
    const form = new FormData()
    form.append("file", new File(["abc"], "foto.png", { type: "image/png" }))

    await expect(api.upload("/photos", form, stored)).resolves.toEqual({
      size: 3,
    })
    const [request] = endpoint.received
    expect(request?.headers.get("Content-Type")).toMatch(
      /^multipart\/form-data; boundary=/
    )
    // The part arrives as the runtime's own Blob (not jsdom's), so compare
    // what it carries rather than its class.
    const file = (await request?.formData())?.get("file")
    expect(file).toMatchObject({ type: "image/png", size: 3 })
  })
})
