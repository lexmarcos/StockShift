import { describe, expect, it } from "vitest"

import type { PrinterFailure } from "@/components/labels/label-printer"
import { classifyPrinterError } from "@/components/labels/niimbot-errors"

class ConnectionClosedError extends Error {
  override name = "ConnectionClosedError"
}

class PrintError extends Error {
  readonly reasonId: number
  constructor(message: string, reasonId: number) {
    super(message)
    this.reasonId = reasonId
  }
}

const CASES: [Error, PrinterFailure][] = [
  [
    new DOMException(
      "User cancelled the requestDevice() chooser.",
      "NotFoundError"
    ),
    { kind: "cancelled" },
  ],
  [
    new DOMException("Bluetooth adapter not available.", "NotFoundError"),
    { kind: "bluetooth-off" },
  ],
  [
    new DOMException(
      "Must be handling a user gesture to show a permission request.",
      "SecurityError"
    ),
    { kind: "tap-again" },
  ],
  [
    new DOMException(
      "Origin is not allowed to access Bluetooth.",
      "SecurityError"
    ),
    { kind: "denied" },
  ],
  [
    new DOMException("Bluetooth permission denied.", "NotAllowedError"),
    { kind: "denied" },
  ],
  [new ConnectionClosedError("Connection is closed"), { kind: "disconnected" }],
  [new Error("Channel is closed"), { kind: "disconnected" }],
  [new PrintError("Print error 2: LackPaper", 2), { kind: "printer", code: 2 }],
  [new PrintError("Feature not supported", 0), { kind: "printer", code: 0 }],
  [new Error("Timeout waiting print status"), { kind: "timeout" }],
  [
    new Error("Unable to perform initial negotiate: Error: Timeout"),
    { kind: "connect" },
  ],
  [
    new DOMException("Connection failed for unknown reason.", "NetworkError"),
    { kind: "connect" },
  ],
]

describe("classifyPrinterError", () => {
  it.each(CASES)("%s", (error, failure) => {
    expect(classifyPrinterError(error)).toEqual(failure)
  })

  it("keeps anything else, named, for the console", () => {
    expect(classifyPrinterError(new TypeError("x is undefined"))).toEqual({
      kind: "unknown",
      detail: "TypeError: x is undefined",
    })
  })
})
