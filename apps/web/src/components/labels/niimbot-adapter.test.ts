import {
  AutoShutdownTime,
  ConnectResult,
  getPrinterMetaById,
  ImageEncoder,
  PageColorType,
  type ConnectionInfo,
  type EncodedImage,
  type PrinterInfo,
  type PrinterModelMeta,
  type PrintOptions,
  type PrintTaskName,
} from "@mmote/niimbluelib"
import { describe, expect, it } from "vitest"

import { LABEL_LAYOUTS } from "@/components/labels/label-layouts"
import { PrinterError } from "@/components/labels/label-printer"
import {
  createNiimbotPrinter,
  encodeLabel,
  type NiimbotClient,
} from "@/components/labels/niimbot-printer"
import { rollLabelRenderer } from "@/components/labels/roll-labels"
import type { LabelBitmap } from "@/components/labels/roll-raster"
import { encodeQr } from "@/lib/qr-code"
import { BoxTextInk } from "@/testing/box-text-ink"

type Step =
  | "printInit"
  | "printPage"
  | "waitForPageFinished"
  | "waitForFinished"
  | "printEnd"

/** niimbluelib's client with the user's D110_M behind it, recording every call. */
class StubClient implements NiimbotClient {
  readonly calls: string[] = []
  readonly jobs: {
    name: PrintTaskName
    options?: Partial<PrintOptions>
    image?: EncodedImage
  }[] = []
  info: Partial<PrinterInfo> = {
    protocolVersion: 4,
    softwareVersion: "4.31",
    hardwareVersion: "4.01",
    printheadWidth: 96,
  }
  connectResult = ConnectResult.ConnectedV3
  connectError: unknown = null
  failStep: { step: Step; error: unknown } | null = null
  fetchRfidOnPrintEnd = true
  private connected = false

  readonly protocol = {
    newPrintTask: (name: PrintTaskName, options?: Partial<PrintOptions>) => {
      const job: (typeof this.jobs)[number] = { name, options }
      this.jobs.push(job)
      const step = (stepName: Step) => () => {
        this.calls.push(stepName)
        if (this.failStep?.step === stepName)
          return Promise.reject(this.failStep.error)
        return Promise.resolve(true)
      }
      return {
        printInit: step("printInit"),
        printPage: (image: EncodedImage) => {
          job.image = image
          return step("printPage")()
        },
        waitForPageFinished: step("waitForPageFinished"),
        waitForFinished: step("waitForFinished"),
        printEnd: step("printEnd"),
      }
    },
  }

  connect(): Promise<ConnectionInfo> {
    this.calls.push("connect")
    if (this.connectError) return Promise.reject(this.connectError)
    this.connected = true
    return Promise.resolve({
      deviceName: "D110_M-H926023169",
      result: this.connectResult,
    })
  }

  disconnect(): Promise<void> {
    this.calls.push("disconnect")
    this.connected = false
    return Promise.resolve()
  }

  isConnected(): boolean {
    return this.connected
  }

  getPrinterInfo(): PrinterInfo {
    const settings = {
      powerSound: false,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime1,
    }
    return { settings, modelId: 2320, ...this.info }
  }

  getModelMetadata(): PrinterModelMeta | undefined {
    return getPrinterMetaById(2320)
  }

  setFetchRfidOnPrintEnd(value: boolean): void {
    this.fetchRfidOnPrintEnd = value
  }
}

function label(): LabelBitmap {
  const render = rollLabelRenderer(
    LABEL_LAYOUTS["niimbot-d110-12x40"],
    203,
    encodeQr,
    new BoxTextInk().paint
  )
  return render({
    code: "7K3QX9M",
    productName: "Kaiak",
    expiresOn: "2027-03-31",
  })
}

async function failureOfCall(call: Promise<unknown>) {
  const error: unknown = await call.catch((caught: unknown) => caught)
  if (!(error instanceof PrinterError))
    throw new Error(`expected a PrinterError, got ${String(error)}`)
  return error.failure
}

describe("NiimbotPrinter on niimbluelib's client", () => {
  it("turns off the RFID read after each job (it would delay the next label)", () => {
    const client = new StubClient()
    createNiimbotPrinter(client)

    expect(client.fetchRfidOnPrintEnd).toBe(false)
  })

  it("prints one label as one job with the model's density and the D110M_V4 task", async () => {
    const client = new StubClient()
    const printer = createNiimbotPrinter(client)
    await printer.connect()

    await printer.printLabel(label())

    expect(client.calls).toEqual([
      "connect",
      "printInit",
      "printPage",
      "waitForPageFinished",
      "waitForFinished",
      "printEnd",
    ])
    expect(client.jobs).toHaveLength(1)
    expect(client.jobs[0]).toMatchObject({
      name: "D110M_V4",
      options: {
        totalPages: 1,
        density: 3,
        statusPollIntervalMs: 100,
        statusTimeoutMs: 8000,
      },
    })
    expect([client.jobs[0]?.image?.rows, client.jobs[0]?.image?.cols]).toEqual([
      320, 96,
    ])
  })

  it("ends the job and says what the printer said when a step fails", async () => {
    const client = new StubClient()
    const printer = createNiimbotPrinter(client)
    await printer.connect()
    client.failStep = {
      step: "waitForFinished",
      error: Object.assign(new Error("Print error 2: LackPaper"), {
        reasonId: 2,
      }),
    }

    const failure = await failureOfCall(printer.printLabel(label()))

    expect(failure).toEqual({ kind: "printer", code: 2 })
    expect(client.calls.at(-1)).toBe("printEnd")
  })

  it("won't print without a connection", async () => {
    const client = new StubClient()
    const printer = createNiimbotPrinter(client)
    await printer.connect()
    await printer.disconnect()

    expect(await failureOfCall(printer.printLabel(label()))).toEqual({
      kind: "disconnected",
    })
  })

  it("reads a closed chooser as hers and anything else on connect as a failed connection", async () => {
    const cancelled = new StubClient()
    cancelled.connectError = new DOMException(
      "User cancelled the requestDevice() chooser.",
      "NotFoundError"
    )
    const broken = new StubClient()
    broken.connectError = new Error(
      "Unable to fetch printer info: Error: Timeout waiting response"
    )

    expect(
      await failureOfCall(createNiimbotPrinter(cancelled).connect())
    ).toEqual({ kind: "cancelled" })
    expect(await failureOfCall(createNiimbotPrinter(broken).connect())).toEqual(
      { kind: "connect" }
    )
  })

  it("lets go of a printer that reports firmware errors on connect", async () => {
    const client = new StubClient()
    client.connectResult = ConnectResult.FirmwareErrors

    expect(await failureOfCall(createNiimbotPrinter(client).connect())).toEqual(
      { kind: "connect" }
    )
    expect(client.calls).toEqual(["connect", "disconnect"])
  })

  it("has no print task for a D110_M on firmware 4.31 that doesn't report protocol 4", async () => {
    const client = new StubClient()
    client.info = { ...client.info, protocolVersion: 5 }
    const printer = createNiimbotPrinter(client)

    expect((await printer.connect()).task).toBeNull()
    await expect(printer.printLabel(label())).rejects.toBeInstanceOf(
      PrinterError
    )
    expect(client.jobs).toEqual([])
  })
})

/** A canvas holding the bitmap, as niimbluelib's own canvas source reads one. */
function canvasOf(bitmap: LabelBitmap): HTMLCanvasElement {
  const data = new Uint8ClampedArray(bitmap.width * bitmap.height * 4)
  bitmap.bits.forEach((bit, index) => {
    data.fill(bit === 1 ? 0 : 255, index * 4, index * 4 + 3)
    data[index * 4 + 3] = 255
  })
  const image = { width: bitmap.width, height: bitmap.height, data }
  const canvas = {
    width: bitmap.width,
    height: bitmap.height,
    getContext: () => ({ getImageData: () => image }),
  }
  if (!readsLikeCanvas(canvas)) throw new Error("fake canvas lost getContext")
  return canvas
}

/** niimbluelib's canvas source only calls getContext("2d").getImageData. */
function readsLikeCanvas(value: object): value is HTMLCanvasElement {
  return "getContext" in value && "width" in value && "height" in value
}

describe("encodeLabel against niimbluelib's canvas encoder", () => {
  it.each(["left", "top"] as const)(
    "sends what encodeCanvas would for the same picture (%s)",
    (direction) => {
      const bitmap = label()

      expect(encodeLabel(bitmap, direction)).toEqual(
        ImageEncoder.encodeCanvas(
          canvasOf(bitmap),
          PageColorType.SingleColor,
          direction
        )
      )
    }
  )
})
