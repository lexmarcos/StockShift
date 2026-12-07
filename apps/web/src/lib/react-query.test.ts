import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "./api-client"
import { createQueryClient, shouldRetry } from "./react-query"

describe("shouldRetry", () => {
  it("never retries a 4xx answer", () => {
    expect(
      shouldRetry(0, new ApiError(401, "authentication required", null))
    ).toBe(false)
    expect(shouldRetry(0, new ApiError(422, "bad", null))).toBe(false)
  })

  it("retries network failures and 5xx twice", () => {
    const offline = new NetworkError("/auth/me", new TypeError("fetch failed"))
    expect(shouldRetry(0, offline)).toBe(true)
    expect(shouldRetry(1, new ApiError(503, "busy", null))).toBe(true)
    expect(shouldRetry(2, offline)).toBe(false)
  })
})

describe("createQueryClient", () => {
  it("uses the retry policy, which tests can switch off", () => {
    expect(createQueryClient().getDefaultOptions().queries?.retry).toBe(
      shouldRetry
    )
    expect(
      createQueryClient({ queries: { retry: false } }).getDefaultOptions()
        .queries?.retry
    ).toBe(false)
  })

  it("never retries mutations: a login must not be sent twice", () => {
    expect(createQueryClient().getDefaultOptions().mutations?.retry).toBe(false)
  })
})
