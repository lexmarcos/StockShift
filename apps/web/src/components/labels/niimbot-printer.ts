import {
  ConnectResult,
  ImageEncoder,
  LabelType,
  modelPrintTasks,
  NiimbotBluetoothClient,
  PageColorType,
  PrinterModel,
  printTaskNames,
  type ImageSource,
  type NiimbotAbstractClient,
  type PrintDirection,
  type PrinterInfo,
  type PrinterModelMeta,
  type PrintTaskName,
} from "@mmote/niimbluelib"

import {
  PrinterError,
  type LabelPrinter,
  type PrinterFailure,
  type PrinterIdentity,
} from "./label-printer"
import { classifyPrinterError } from "./niimbot-errors"
import type { LabelBitmap } from "./roll-raster"

// NIIMBOT printers over Web Bluetooth through niimbluelib (MIT, pinned at
// 0.50.1: its print tasks and model table change between versions). A lazy
// chunk of its own, imported when she taps "Imprimir na etiquetadora"
// (build/login-bundle-budget.ts keeps it off the login).

/** The bitmap as niimbluelib reads pixels; "left" turns it 90° clockwise like its canvas source. */
export class BitmapImageSource implements ImageSource {
  readonly width: number
  readonly height: number
  private readonly bitmap: LabelBitmap

  constructor(bitmap: LabelBitmap) {
    this.bitmap = bitmap
    this.width = bitmap.width
    this.height = bitmap.height
  }

  getPixelColor(x: number, y: number, direction: PrintDirection): number {
    const [column, row] =
      direction === "left" ? [y, this.height - 1 - x] : [x, y]
    // The encoder asks past the last head column before it checks the range.
    if (column < 0 || column >= this.width || row < 0 || row >= this.height)
      return 0xffffff
    return this.bitmap.bits[row * this.width + column] === 1 ? 0 : 0xffffff
  }
}

/**
 * Encodes a label for the printer: rows along the feed, columns across the
 * head.
 *
 * @example encodeLabel(bitmap, "left").cols // 96
 */
export function encodeLabel(bitmap: LabelBitmap, direction: PrintDirection) {
  return ImageEncoder.encode(
    new BitmapImageSource(bitmap),
    PageColorType.SingleColor,
    direction
  )
}

// Firmware from which a D110_M is known to print with D110M_V4, not B1
// (niimbluelib issue #1: 4.10 and 4.13 printed with B1, 4.25 with D110M_V4).
const D110M_V4_FIRMWARE = 4.25

/**
 * The print task for a model, or null when niimbluelib would only guess:
 * a model it has no entry for (it falls back to D110M_V4 on protocol 4+),
 * or a D110_M with firmware 4.25+ that doesn't report protocol 4 (it falls
 * back to B1, which those firmwares don't print with).
 *
 * @example chooseTask(PrinterModel.D110_M, 4, "4.31") // "D110M_V4"
 */
export function chooseTask(
  model: PrinterModel | null,
  protocolVersion: number | null,
  firmware: string | null
): PrintTaskName | null {
  if (model === null) return null
  const entries = printTaskNames.map(
    (name) => [name, modelPrintTasks[name] ?? []] as const
  )
  const exact = entries.find(([, list]) =>
    list.some(
      (entry) =>
        typeof entry === "object" &&
        entry.m === model &&
        entry.v === protocolVersion
    )
  )
  if (exact) return exact[0]
  const plain = entries.find(([, list]) =>
    list.some((entry) => entry === model)
  )
  if (!plain) return null
  const newFirmware = Number(firmware) >= D110M_V4_FIRMWARE
  const d110m = model === PrinterModel.D110_M
  if (d110m && (firmware === null || newFirmware)) return null
  return plain[0]
}

/** @example dpiOf(info, meta) // 203 */
function dpiOf(info: PrinterInfo, meta: PrinterModelMeta | undefined) {
  // Protocol 4+ capabilities say 200 for the 203 dpi heads, 300 for others.
  if (info.capabilities?.printheadDpi === 300) return 300
  return meta?.dpi ?? null
}

/**
 * What niimbluelib learnt on connect, in the project's terms.
 *
 * @example identityOf(client, "D110_M-H926023169")
 */
export function identityOf(
  client: Pick<NiimbotAbstractClient, "getPrinterInfo" | "getModelMetadata">,
  deviceName: string | null
): PrinterIdentity {
  const info = client.getPrinterInfo()
  const meta = client.getModelMetadata()
  const model = meta?.model ?? null
  const firmware = info.softwareVersion ?? null
  const protocolVersion = info.protocolVersion ?? null
  return {
    deviceName,
    model,
    modelId: info.modelId ?? null,
    firmware,
    hardware: info.hardwareVersion ?? null,
    protocolVersion,
    dpi: dpiOf(info, meta),
    headDots: info.capabilities?.printheadWidth ?? info.printheadWidth ?? null,
    printDirection: meta?.printDirection ?? null,
    task: chooseTask(model, protocolVersion, firmware),
  }
}

/** Failures while connecting are all "couldn't connect", except hers. */
function connectFailure(error: unknown): PrinterFailure {
  const failure = classifyPrinterError(error)
  const hers = ["cancelled", "bluetooth-off", "denied", "tap-again"]
  return hers.includes(failure.kind) ? failure : { kind: "connect" }
}

type Session = {
  identity: PrinterIdentity
  task: PrintTaskName
  direction: PrintDirection
  density: number
}

class NiimbotPrinter implements LabelPrinter {
  private readonly client = new NiimbotBluetoothClient()
  private session: Session | null = null

  async connect(): Promise<PrinterIdentity> {
    try {
      const result = await this.client.connect()
      const identity = identityOf(this.client, result.deviceName ?? null)
      if (result.result === ConnectResult.FirmwareErrors) {
        await this.disconnect()
        throw new PrinterError({ kind: "connect" })
      }
      this.session = sessionOf(identity, this.client)
      return identity
    } catch (error) {
      if (error instanceof PrinterError) throw error
      throw new PrinterError(connectFailure(error), { cause: error })
    }
  }

  isConnected(): boolean {
    return this.client.isConnected()
  }

  async printLabel(bitmap: LabelBitmap): Promise<void> {
    const session = this.session
    if (!session || !this.client.isConnected())
      throw new PrinterError({ kind: "disconnected" })
    const task = this.client.protocol.newPrintTask(session.task, {
      totalPages: 1,
      density: session.density,
      labelType: LabelType.WithGaps,
      statusPollIntervalMs: 100,
      statusTimeoutMs: 8_000,
    })
    try {
      await task.printInit()
      await task.printPage(encodeLabel(bitmap, session.direction), 1)
      await task.waitForPageFinished()
      await task.waitForFinished()
    } catch (error) {
      throw new PrinterError(classifyPrinterError(error), { cause: error })
    } finally {
      // Ends the job on the printer even after a failure (niimbluelib's example).
      await task.printEnd().catch(() => undefined)
    }
  }

  async disconnect(): Promise<void> {
    this.session = null
    await this.client.disconnect().catch(() => undefined)
  }
}

/** Printing settings; a printer without a task gets none (refused upstream). */
function sessionOf(
  identity: PrinterIdentity,
  client: NiimbotAbstractClient
): Session | null {
  const task = printTaskNames.find((name) => name === identity.task)
  if (task === undefined) return null
  return {
    identity,
    task,
    direction: identity.printDirection ?? "left",
    density: client.getModelMetadata()?.densityDefault ?? 3,
  }
}

/** @example const printer = createNiimbotPrinter(); await printer.connect() */
export function createNiimbotPrinter(): LabelPrinter {
  return new NiimbotPrinter()
}
