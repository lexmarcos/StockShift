import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { ScanFormat, ScanResult } from "@/lib/barcode-decoder"
import { FakeBarcodeReader, FakeCamera } from "@/testing/fake-camera"
import { installDevice, type Device } from "@/testing/render-app"

import type { CameraProblem } from "./camera"
import type { ReadVerdict } from "./read-verdict"
import { ScannerOverlay } from "./scanner-overlay"
import type { ReadTaker } from "./use-barcode-scanner"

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
  formats?: readonly ScanFormat[]
  once?: boolean
  /** What the screen makes of a code (a promise: after a lookup). */
  judge?: (result: ScanResult) => ReadVerdict
  lookUp?: (result: ScanResult) => Promise<ReadVerdict>
}

function renderScanner({
  camera = new FakeCamera(),
  reader = new FakeBarcodeReader(),
  device = "phone",
  formats,
  once,
  judge = () => "accepted",
  lookUp,
}: Setup = {}) {
  installDevice(device)
  const detected: ScanResult[] = []
  const vibrate = vi.fn()
  const onClose = vi.fn()
  const clock = new FakeClock()
  const sources = reader.sources()
  const taker: ReadTaker = once
    ? { once, judge, onDetected: (result) => void detected.push(result) }
    : {
        onDetected: (result) => {
          detected.push(result)
          return lookUp ? lookUp(result) : judge(result)
        },
      }
  const ui = (open: boolean) => (
    <ScannerOverlay
      open={open}
      onClose={onClose}
      {...taker}
      camera={camera}
      decoderSources={sources}
      scanIntervalMs={5}
      now={clock.now}
      vibrate={vibrate}
      formats={formats}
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
    reopen: () => view.rerender(ui(true)),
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

function finder() {
  return document.querySelector('[data-slot="viewfinder"]')
}

describe("BarcodeScanner viewfinder", () => {
  it.each<[readonly ScanFormat[] | undefined, string, string]>([
    [["qr_code"], "square", "Aponte para a etiqueta QR"],
    [["ean_13", "ean_8"], "wide", "Aponte para o código de barras"],
    [undefined, "square", "Aponte para o código de barras ou a etiqueta QR"],
  ])("for %j shows a %s frame and what to aim at", async (...row) => {
    const [formats, shape, hint] = row
    renderScanner({ formats })

    expect(await screen.findByText(hint)).toBeVisible()
    await waitFor(() => expect(finder()).toHaveAttribute("data-shape", shape))
  })

  it("marks a read in the frame, then waits for the next one", async () => {
    const { reader } = renderScanner()
    reader.show(EAN)

    await waitFor(() => expect(finder()).toHaveAttribute("data-read"))
    await waitFor(() => expect(finder()).not.toHaveAttribute("data-read"))
  })

  it("says our label's code as it is printed", async () => {
    const { reader } = renderScanner({ formats: ["qr_code"] })
    reader.show({ format: "qr_code", rawValue: "SS1:7K3QX9M" })

    expect(await screen.findByText("Lido: 7K3 QX9M")).toBeVisible()
  })

  it("opens again without the last read", async () => {
    const { reader, close, reopen } = renderScanner()
    reader.show(EAN)
    await screen.findByText("Lido: 7891234567895")

    reader.show()
    close()
    reopen()

    expect(await screen.findByText(/^Aponte para/)).toBeVisible()
    expect(screen.queryByText(/^Lido:/)).not.toBeInTheDocument()
  })
})

const LABEL = { format: "qr_code", rawValue: "SS1:7K3QX9M" }
const OTHER_LABEL = { format: "qr_code", rawValue: "SS1:2222222" }

function mark() {
  return finder()?.querySelector('[data-slot="verdict-mark"]') ?? null
}

describe("BarcodeScanner showing the screen's verdict", () => {
  it.each([
    ["accepted", "Lido: 7K3 QX9M", "rounded-full"],
    ["refused", "Recusado: 7K3 QX9M", "rounded-lg"],
  ] as const)("an %s code has its own mark, words and buzz", async (...row) => {
    const [verdict, words, shape] = row
    const { reader, vibrate } = renderScanner({ judge: () => verdict })
    reader.show(LABEL)

    expect(await screen.findByText(words)).toBeVisible()
    expect(finder()).toHaveAttribute("data-verdict", verdict)
    expect(mark()).toHaveAttribute("data-verdict", verdict)
    expect(mark()).toHaveClass(shape)
    expect(vibrate.mock.calls).toEqual([[verdict]])
    // The mark leaves; the words stay for whoever looked away.
    await waitFor(() => expect(mark()).toBeNull(), { timeout: 3000 })
    expect(screen.getByText(words)).toBeVisible()
  })

  it("promises nothing while the screen looks it up, and reads on meanwhile", async () => {
    const answers = new Map<string, (verdict: ReadVerdict) => void>()
    const { reader, detected, vibrate } = renderScanner({
      lookUp: ({ value }) =>
        new Promise((resolve) => answers.set(value, resolve)),
    })
    reader.show(LABEL)
    await waitFor(() => expect(detected).toHaveLength(1))
    expect(await screen.findByText("Lido: 7K3 QX9M")).toBeVisible()
    expect(mark()).toBeNull()
    expect(vibrate).not.toHaveBeenCalled()

    reader.show(OTHER_LABEL)
    await waitFor(() => expect(detected).toHaveLength(2))
    act(() => answers.get("SS1:7K3QX9M")?.("refused"))

    expect(await screen.findByText("Recusado: 7K3 QX9M")).toBeVisible()
    expect(mark()).toHaveAttribute("data-verdict", "refused")
    act(() => answers.get("SS1:2222222")?.("accepted"))
    expect(await screen.findByText(/^Lido: /)).toBeVisible()
    expect(mark()).toHaveAttribute("data-verdict", "accepted")
  })

  it("keeps still when the answer comes after she closed it", async () => {
    const answers: ((verdict: ReadVerdict) => void)[] = []
    const { reader, detected, vibrate, close } = renderScanner({
      lookUp: () => new Promise((resolve) => void answers.push(resolve)),
    })
    reader.show(LABEL)
    await waitFor(() => expect(detected).toHaveLength(1))

    close()
    answers[0]?.("refused")
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(vibrate).not.toHaveBeenCalled()
  })

  it("refuses in sight the one code of a screen that then closes", async () => {
    const { reader, detected, vibrate } = renderScanner({
      once: true,
      judge: () => "refused",
    })
    reader.show(LABEL)

    await waitFor(() =>
      expect(mark()).toHaveAttribute("data-verdict", "refused")
    )
    expect(detected).toEqual([])
    await waitFor(() => expect(detected).toHaveLength(1))
    expect(vibrate.mock.calls).toEqual([["refused"]])
  })
})

describe("BarcodeScanner taking one code", () => {
  it("shows the read before reporting it, and takes no other", async () => {
    const { detected, vibrate, reader } = renderScanner({ once: true })
    reader.show({ format: "qr_code", rawValue: "SS1:7K3QX9M" })

    await waitFor(() => expect(finder()).toHaveAttribute("data-read"))
    expect(detected).toEqual([])
    reader.show({ format: "qr_code", rawValue: "SS1:OTHER" })

    await waitFor(() =>
      expect(detected).toEqual([{ format: "qr_code", value: "SS1:7K3QX9M" }])
    )
    const frames = reader.frames
    await waitFor(() => expect(reader.frames).toBeGreaterThan(frames + 5))
    expect(detected).toHaveLength(1)
    expect(vibrate).toHaveBeenCalledTimes(1)
  })

  it("reports nothing when closed before that", async () => {
    const { detected, reader, close } = renderScanner({ once: true })
    reader.show({ format: "qr_code", rawValue: "SS1:7K3QX9M" })
    await waitFor(() => expect(finder()).toHaveAttribute("data-read"))

    close()
    await new Promise((resolve) => setTimeout(resolve, 600))

    expect(detected).toEqual([])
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

  it.each<[readonly ScanFormat[] | undefined, RegExp]>([
    [["qr_code"], /^O código impresso na etiqueta: 7 letras e números/],
    [["ean_13"], /^Os números embaixo das barras\.$/],
    [undefined, /^Os números embaixo das barras ou o código da etiqueta/],
  ])("for %j asks for what the screen takes", async (formats, hint) => {
    const { user } = renderScanner({ formats })
    await user.click(
      await screen.findByRole("button", { name: "Digitar código" })
    )

    expect(screen.getByLabelText("Código")).toHaveAccessibleDescription(hint)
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
