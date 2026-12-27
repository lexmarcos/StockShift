import { render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { FakeBarcodeReader, FakeCamera } from "@/testing/fake-camera"
import { installDevice } from "@/testing/render-app"

import { BarcodeScanner } from "./barcode-scanner"

afterEach(() => vi.restoreAllMocks())

describe("BarcodeScanner (lazy entry point)", () => {
  it("renders nothing, and asks for no camera, until first opened", async () => {
    installDevice("phone")
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined)
    const camera = new FakeCamera()
    const sources = new FakeBarcodeReader().sources()
    const ui = (open: boolean) => (
      <BarcodeScanner
        open={open}
        onClose={() => {}}
        onDetected={() => "accepted"}
        camera={camera}
        decoderSources={sources}
      />
    )
    const view = render(ui(false))

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(camera.requests).toEqual([])

    view.rerender(ui(true))

    expect(
      await screen.findByRole("dialog", { name: "Ler código" })
    ).toBeVisible()
  })
})
