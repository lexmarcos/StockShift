import { describe, expect, it } from "vitest"

import { phoneOf } from "@/testing/fake-sales-rules"
import { seededRandom } from "@/testing/seeded-random"

import { formatPhone, phoneDigits } from "./phone"

describe("phoneDigits", () => {
  it.each([
    ["+55 (84) 99876-5432", "84998765432"],
    ["84998765432", "84998765432"],
    ["084 3321-1234", "8433211234"],
    ["(84) 3321.1234", "8433211234"],
    ["55 84 3321 1234", "8433211234"],
  ])("reads %s as %s", (raw, digits) => {
    expect(phoneDigits(raw)).toBe(digits)
  })

  it("is null when blank and undefined for what the API refuses", () => {
    expect(phoneDigits("   ")).toBeNull()
    for (const raw of [
      "9876-5432",
      "84 8876-5432",
      "04 99876-5432",
      "84 99876-5432 ramal 2",
      "84 6321-1234",
    ])
      expect(phoneDigits(raw), raw).toBeUndefined()
  })

  it("agrees with the fake API on seeded numbers", () => {
    const random = seededRandom(5)
    const pieces = ["", " ", "(", ")", "-", ".", "+", "55", "0", "9"]
    for (let run = 0; run < 1000; run += 1) {
      let raw = ""
      const length = 8 + Math.floor(random() * 8)
      for (let i = 0; i < length; i += 1)
        raw +=
          random() < 0.8
            ? String(Math.floor(random() * 10))
            : (pieces[Math.floor(random() * pieces.length)] ?? "")
      const fake = phoneOf(raw)
      const expected = "digits" in fake ? fake.digits : undefined
      expect(phoneDigits(raw), raw).toBe(expected)
    }
  })
})

describe("formatPhone", () => {
  it("writes mobiles and landlines as people do", () => {
    expect(formatPhone("84998765432")).toBe("(84) 99876-5432")
    expect(formatPhone("8433211234")).toBe("(84) 3321-1234")
    expect(formatPhone("123")).toBe("123")
  })
})
