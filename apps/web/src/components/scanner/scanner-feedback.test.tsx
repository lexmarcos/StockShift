import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { FakeBarcodeReader, FakeCamera } from "@/testing/fake-camera"
import { installDevice } from "@/testing/render-app"

import { ScannerOverlay } from "./scanner-overlay"

beforeEach(() => {
  // jsdom has no media playback; the browser's play() resolves.
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

function renderWithFeedback(feedback: string) {
  installDevice("phone")
  render(
    <ScannerOverlay
      open
      onClose={() => {}}
      onDetected={() => "accepted"}
      camera={new FakeCamera()}
      decoderSources={new FakeBarcodeReader().sources()}
      scanIntervalMs={5}
      feedback={<p>{feedback}</p>}
    />
  )
  return userEvent.setup()
}

describe("BarcodeScanner feedback", () => {
  it("shows the screen's tally under the camera and under manual entry", async () => {
    const user = renderWithFeedback("12 lidas · faltam 3")
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("12 lidas · faltam 3")

    await user.click(screen.getByRole("button", { name: "Digitar código" }))

    expect(screen.getByLabelText("Código")).toBeVisible()
    expect(screen.getByText("12 lidas · faltam 3")).toBeVisible()
  })
})
