import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { ScanResult } from "@/lib/barcode-decoder"
import { FakeBarcodeReader, FakeCamera } from "@/testing/fake-camera"
import { installDevice, type Device } from "@/testing/render-app"

import type { CameraProblem } from "./camera"
import { ScannerOverlay } from "./scanner-overlay"

const EAN = { format: "ean_13", rawValue: "7891234567895" }

class FakeClock {
  time = 0
  now = () => this.time
  advance(ms: number) {
    this.time += ms
  }
}

function setPageVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  })
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
}

type Setup = {
  camera?: FakeCamera | CameraProblem
  reader?: FakeBarcodeReader
  device?: Device
}

function renderScanner({
  camera = new FakeCamera(),
  reader = new FakeBarcodeReader(),
  device = "phone",
}: Setup = {}) {
  installDevice(device)
  const detected: ScanResult[] = []
  const vibrate = vi.fn()
  const onClose = vi.fn()
  const clock = new FakeClock()
  const sources = reader.sources()
  const ui = (open: boolean) => (
    <ScannerOverlay
      open={open}
      onClose={onClose}
      onDetected={(result) => detected.push(result)}
      camera={camera}
      decoderSources={sources}
      scanIntervalMs={5}
      now={clock.now}
      vibrate={vibrate}
    />
  )
  const view = render(ui(true))
  return {
    detected,
    vibrate,
    onClose,
    clock,
    reader,
    user: userEvent.setup(),
    close: () => view.rerender(ui(false)),
    unmount: view.unmount,
  }
}

function fakeCamera(setup: (camera: FakeCamera) => void = () => {}) {
  const camera = new FakeCamera()
  setup(camera)
  return camera
}

beforeEach(() => {
  // jsdom has no media playback; the browser's play() resolves.
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined)
})

afterEach(() => {
  setPageVisibility("visible")
  vi.restoreAllMocks()
})

describe("BarcodeScanner reading codes", () => {
  it("opens the rear camera and reports a code in view once", async () => {
    const camera = fakeCamera()
    const { detected, vibrate, reader } = renderScanner({ camera })
    reader.show(EAN)

    expect(await screen.findByText("Lido: 7891234567895")).toBeVisible()
    // Still in view for many more frames: no repeats.
    await waitFor(() => expect(reader.frames).toBeGreaterThan(10))
    expect(detected).toEqual([{ format: "ean_13", value: "7891234567895" }])
    expect(vibrate).toHaveBeenCalledTimes(1)
    expect(camera.requests[0]?.video).toMatchObject({
      facingMode: { ideal: "environment" },
    })
  })

  it("reports the same code again after it left the view", async () => {
    const { detected, reader, clock } = renderScanner()
    reader.show(EAN)
    await waitFor(() => expect(detected).toHaveLength(1))

    reader.show()
    clock.advance(2500)
    const framesWithout = reader.frames
    await waitFor(() => expect(reader.frames).toBeGreaterThan(framesWithout))
    reader.show(EAN)

    await waitFor(() => expect(detected).toHaveLength(2))
  })

  it("ignores a product barcode whose check digit is wrong (a misread)", async () => {
    const { detected, reader } = renderScanner()
    reader.show({ format: "ean_13", rawValue: "7891234567894" })

    await waitFor(() => expect(reader.frames).toBeGreaterThan(5))
    expect(detected).toEqual([])
    reader.show({ format: "qr_code", rawValue: "SS-7K3QX9" })
    await waitFor(() =>
      expect(detected).toEqual([{ format: "qr_code", value: "SS-7K3QX9" }])
    )
  })

  it("ignores a one-frame misread whose check digit is valid", async () => {
    const { detected, reader } = renderScanner()
    const right = { format: "ean_13", rawValue: "7908371662793" }
    reader.show(right)
    reader.showFrames([{ format: "ean_13", rawValue: "4908334166279" }])

    await waitFor(() => expect(reader.frames).toBeGreaterThan(8))
    expect(detected).toEqual([{ format: "ean_13", value: "7908371662793" }])
  })
})

describe("BarcodeScanner releasing the camera", () => {
  it("stops every track when closed", async () => {
    const camera = fakeCamera()
    const { close } = renderScanner({ camera })
    await waitFor(() => expect(camera.live).toHaveLength(1))

    close()

    expect(camera.live).toEqual([])
    expect(camera.latest?.track.stopped).toBe(true)
  })

  it("stops every track when unmounted", async () => {
    const camera = fakeCamera()
    const { unmount } = renderScanner({ camera })
    await waitFor(() => expect(camera.live).toHaveLength(1))

    unmount()

    expect(camera.live).toEqual([])
  })

  it("stops the camera when the page is hidden and reopens it when shown", async () => {
    const camera = fakeCamera()
    renderScanner({ camera })
    await waitFor(() => expect(camera.live).toHaveLength(1))

    setPageVisibility("hidden")
    expect(camera.live).toEqual([])

    setPageVisibility("visible")
    await waitFor(() => expect(camera.live).toHaveLength(1))
    expect(camera.streams).toHaveLength(2)
  })

  it("stops a camera granted after the scanner was already closed", async () => {
    const camera = fakeCamera((c) => c.hold())
    const { close } = renderScanner({ camera })
    await waitFor(() => expect(camera.requests).toHaveLength(1))

    close()
    await act(async () => camera.release())

    expect(camera.streams).toHaveLength(1)
    expect(camera.live).toEqual([])
  })

  it("lets go of the camera while a code is typed", async () => {
    const camera = fakeCamera()
    const { user } = renderScanner({ camera })
    await waitFor(() => expect(camera.live).toHaveLength(1))

    await user.click(screen.getByRole("button", { name: "Digitar código" }))

    expect(camera.live).toEqual([])
  })
})

describe("BarcodeScanner when the camera can't help", () => {
  it.each([
    ["NotAllowedError", "A câmera está bloqueada para o StockShift."],
    ["NotFoundError", "Nenhuma câmera encontrada neste aparelho."],
    ["NotReadableError", "A câmera parou ou está sendo usada por outro app."],
  ])("explains %s and offers manual entry", async (errorName, message) => {
    renderScanner({ camera: fakeCamera((c) => c.failWith(errorName)) })

    expect(await screen.findByRole("alert")).toHaveTextContent(message)
    expect(screen.getByRole("button", { name: "Digitar código" })).toBeVisible()
  })

  it("tells how to unblock the camera and tries again", async () => {
    const camera = fakeCamera((c) => c.failWith("NotAllowedError"))
    const { user } = renderScanner({ camera })
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ajustes › Safari › Câmera"
    )

    camera.grant()
    await user.click(screen.getByRole("button", { name: "Tentar de novo" }))

    await waitFor(() => expect(camera.live).toHaveLength(1))
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("says the camera needs HTTPS on an insecure page", async () => {
    renderScanner({ camera: "insecure" })

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A câmera só funciona em conexão segura."
    )
  })

  it("says decoding is unsupported and releases the camera it opened", async () => {
    const camera = fakeCamera()
    const reader = new FakeBarcodeReader()
    reader.supported = false
    renderScanner({ camera, reader })

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Este navegador não consegue ler códigos pela câmera."
    )
    expect(camera.live).toEqual([])
  })

  it("shows the camera stopping (another app took it)", async () => {
    const camera = fakeCamera()
    renderScanner({ camera })
    await waitFor(() => expect(camera.live).toHaveLength(1))

    act(() => camera.latest?.track.end())

    expect(await screen.findByRole("alert")).toHaveTextContent("A câmera parou")
  })
})

describe("BarcodeScanner manual entry", () => {
  it("checks the digits and reports a typed barcode", async () => {
    const { user, detected } = renderScanner()
    await user.click(
      await screen.findByRole("button", { name: "Digitar código" })
    )

    await user.type(screen.getByLabelText("Código"), "7891234567894")
    await user.click(screen.getByRole("button", { name: "Usar código" }))
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Código de barras inválido"
    )
    expect(detected).toEqual([])

    await user.clear(screen.getByLabelText("Código"))
    await user.type(screen.getByLabelText("Código"), "789 1234 567895")
    await user.click(screen.getByRole("button", { name: "Usar código" }))
    expect(detected).toEqual([{ format: "ean_13", value: "7891234567895" }])
  })

  it("goes back to the camera", async () => {
    const camera = fakeCamera()
    const { user } = renderScanner({ camera })
    await user.click(
      await screen.findByRole("button", { name: "Digitar código" })
    )

    await user.click(
      screen.getByRole("button", { name: "Voltar para a câmera" })
    )

    await waitFor(() => expect(camera.live).toHaveLength(1))
  })
})

describe("BarcodeScanner torch and layout", () => {
  it("switches the flashlight when the camera has one", async () => {
    const camera = fakeCamera((c) => c.grant({ torch: true }))
    const { user } = renderScanner({ camera })
    const torch = await screen.findByRole("button", { name: "Lanterna" })
    expect(torch).toHaveAttribute("aria-pressed", "false")

    await user.click(torch)

    await waitFor(() => expect(torch).toHaveAttribute("aria-pressed", "true"))
    expect(camera.latest?.track.appliedTorch).toEqual([true])
  })

  it("keeps the footer to manual entry when a flashlight shows up", async () => {
    const camera = fakeCamera((c) => c.grant({ torch: true }))
    renderScanner({ camera })
    const torch = await screen.findByRole("button", { name: "Lanterna" })
    const footer = document.querySelector('[data-slot="dialog-footer"]')

    // The light lives on the camera image; the footer never changes shape,
    // so a thumb on "Digitar código" can't land on the light.
    expect(footer).not.toContainElement(torch)
    expect(
      [...(footer?.querySelectorAll("button") ?? [])].map((b) => b.textContent)
    ).toEqual(["Digitar código"])
  })

  it("has no flashlight button when the camera has none", async () => {
    const camera = fakeCamera()
    renderScanner({ camera })
    await waitFor(() => expect(camera.live).toHaveLength(1))

    expect(
      screen.queryByRole("button", { name: "Lanterna" })
    ).not.toBeInTheDocument()
  })

  it.each<Device>(["phone", "desktop"])(
    "on a %s, closes with the X button",
    async (device) => {
      const { user, onClose } = renderScanner({ device })

      await user.click(screen.getByRole("button", { name: "Fechar" }))

      expect(onClose).toHaveBeenCalledTimes(1)
    }
  )

  it("fills the screen on a phone", () => {
    renderScanner({ device: "phone" })

    expect(
      document.querySelector('[data-slot="dialog-content"]')
    ).toHaveAttribute("data-fullscreen")
  })
})
