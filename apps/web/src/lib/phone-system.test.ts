import { describe, expect, it } from "vitest"

import { isPhoneSystem } from "./phone-system"

describe("isPhoneSystem", () => {
  it.each([
    [
      "an iPhone's Safari",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1",
    ],
    [
      "Chrome on Android",
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Mobile Safari/537.36",
    ],
  ])("knows %s", (_, userAgent) => {
    expect(isPhoneSystem(userAgent)).toBe(true)
  })

  it.each([
    [
      "Windows",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",
    ],
    [
      "a Mac (and an iPad, which says the same)",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15",
    ],
    [
      "Linux",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36",
    ],
  ])("isn't fooled by %s", (_, userAgent) => {
    expect(isPhoneSystem(userAgent)).toBe(false)
  })
})
