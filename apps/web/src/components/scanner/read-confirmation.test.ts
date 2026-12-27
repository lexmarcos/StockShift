import { describe, expect, it } from "vitest"

import type { ScanResult } from "@/lib/barcode-decoder"

import { ReadConfirmation } from "./read-confirmation"

// The misread reported from the store: both check digits are valid.
const RIGHT: ScanResult = { format: "ean_13", value: "7908371662793" }
const MISREAD: ScanResult = { format: "ean_13", value: "4908334166279" }
const LABEL: ScanResult = { format: "qr_code", value: "SS-7K3QX9" }

/** Feeds frames 100 ms apart; returns what each one let through. */
function feed(confirmation: ReadConfirmation, frames: ScanResult[][]) {
  return frames.map((frame, i) => confirmation.confirm(frame, i * 100))
}

describe("ReadConfirmation", () => {
  it("lets a product barcode through once three frames agree", () => {
    const read = feed(new ReadConfirmation(), [[RIGHT], [RIGHT], [RIGHT]])

    expect(read).toEqual([[], [], [RIGHT]])
  })

  it("drops a misread that other frames contradict", () => {
    const read = feed(new ReadConfirmation(), [
      [MISREAD],
      [RIGHT],
      [MISREAD],
      [RIGHT],
      [RIGHT],
      [RIGHT],
    ])

    expect(read.flat()).toEqual([RIGHT])
  })

  it("starts over when another code comes in between", () => {
    const read = feed(new ReadConfirmation(), [
      [RIGHT],
      [RIGHT],
      [MISREAD],
      [RIGHT],
      [RIGHT],
    ])

    expect(read.flat()).toEqual([])
  })

  it("counts over frames that read nothing", () => {
    const read = feed(new ReadConfirmation(), [
      [RIGHT],
      [],
      [RIGHT],
      [],
      [RIGHT],
    ])

    expect(read.at(-1)).toEqual([RIGHT])
  })

  it("counts a code that shows twice in one frame once", () => {
    const read = feed(new ReadConfirmation(), [
      [RIGHT, RIGHT],
      [RIGHT, RIGHT],
    ])

    expect(read.flat()).toEqual([])
  })

  it("confirms two products held side by side", () => {
    const both = [RIGHT, { format: "ean_13", value: "7891234567895" } as const]

    expect(feed(new ReadConfirmation(), [both, both, both]).at(-1)).toEqual(
      both
    )
  })

  it("forgets readings from too long ago", () => {
    const confirmation = new ReadConfirmation()
    confirmation.confirm([RIGHT], 0)
    confirmation.confirm([RIGHT], 100)

    expect(confirmation.confirm([RIGHT], 1600)).toEqual([])
  })

  it("lets a QR label through at once, without disturbing the count", () => {
    const read = feed(new ReadConfirmation(), [
      [RIGHT],
      [LABEL],
      [RIGHT],
      [RIGHT],
    ])

    expect(read).toEqual([[], [LABEL], [], [RIGHT]])
  })

  it("is pending only while a recent code still needs frames", () => {
    const confirmation = new ReadConfirmation()
    expect(confirmation.isPending(0)).toBe(false)

    confirmation.confirm([RIGHT], 0)
    expect(confirmation.isPending(100)).toBe(true)
    expect(confirmation.isPending(1500)).toBe(false)

    feed(confirmation, [[RIGHT], [RIGHT], [RIGHT]])
    expect(confirmation.isPending(300)).toBe(false)
  })
})
