import { describe, expect, it } from "vitest"

import { parseEnv } from "./env"

describe("parseEnv", () => {
  it("defaults the API to the same-origin /api path", () => {
    expect(parseEnv({})).toEqual({ apiUrl: "/api" })
  })

  it("drops a trailing slash so paths join cleanly", () => {
    expect(parseEnv({ VITE_APP_API_URL: "/backend/" })).toEqual({
      apiUrl: "/backend",
    })
  })

  it("rejects a cross-origin URL, naming the key", () => {
    expect(() =>
      parseEnv({ VITE_APP_API_URL: "http://127.0.0.1:8081" })
    ).toThrow(/VITE_APP_API_URL: expected a same-origin path like \/api/)
  })
})
