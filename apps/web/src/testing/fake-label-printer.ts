import type { ImageDelivery } from "@/components/labels/image-delivery"
import {
  PrinterError,
  type LabelPrinter,
  type LoadLabelPrinter,
  type PrinterFailure,
  type PrinterIdentity,
} from "@/components/labels/label-printer"
import type { LabelBitmap } from "@/components/labels/roll-raster"
import type { RollServices } from "@/components/labels/roll-services"
import { BoxTextInk } from "@/testing/box-text-ink"

function noop(): void {}

/** The user's printer as niimbluelib should report it (her Niimbot app's screen). */
export const USERS_D110M: PrinterIdentity = {
  deviceName: "D110_M-H926023169",
  model: "D110_M",
  modelId: 2320,
  firmware: "4.31",
  hardware: "4.01",
  protocolVersion: 4,
  dpi: 203,
  headDots: 96,
  printDirection: "left",
  task: "D110M_V4",
}

/**
 * A Bluetooth label printer in memory: records each label printed, fails a
 * chosen label once (`failWhenPrinted`), refuses the connection
 * (`connectFailure`) or holds a label mid-print (`holdWhenPrinted`).
 *
 * @example const printer = new FakeLabelPrinter(); render(<PrintLabels roll={printer.services()} … />)
 */
export class FakeLabelPrinter implements LabelPrinter {
  identity: PrinterIdentity = USERS_D110M
  connectFailure: PrinterFailure | null = null
  readonly printed: LabelBitmap[] = []
  readonly ink = new BoxTextInk()
  connects = 0
  disconnects = 0
  private connected = false
  private connectGate: Promise<void> | null = null
  private readonly failures = new Map<number, PrinterFailure>()
  private held: { count: number; gate: Promise<void> } | null = null

  load: LoadLabelPrinter = () => Promise.resolve(() => this)

  /** The printing attempt made once `count` labels are out fails with `failure`, once. */
  failWhenPrinted(count: number, failure: PrinterFailure): void {
    this.failures.set(count, failure)
  }

  /** The attempt made once `count` labels are out waits for the returned release. */
  holdWhenPrinted(count: number): () => void {
    let release = noop
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    this.held = { count, gate }
    return () => release()
  }

  /** The next connect waits (the chooser stays open) until the returned release. */
  holdConnect(): () => void {
    let release = noop
    this.connectGate = new Promise<void>((resolve) => {
      release = resolve
    })
    return () => release()
  }

  async connect(): Promise<PrinterIdentity> {
    this.connects += 1
    const gate = this.connectGate
    this.connectGate = null
    if (gate) await gate
    if (this.connectFailure) throw new PrinterError(this.connectFailure)
    this.connected = true
    return this.identity
  }

  isConnected(): boolean {
    return this.connected
  }

  async printLabel(bitmap: LabelBitmap): Promise<void> {
    if (!this.connected) throw new PrinterError({ kind: "disconnected" })
    const count = this.printed.length
    const held = this.held
    if (held?.count === count) {
      this.held = null
      await held.gate
    }
    const failure = this.failures.get(count)
    if (failure) {
      this.failures.delete(count)
      if (failure.kind === "disconnected") this.connected = false
      throw new PrinterError(failure)
    }
    this.printed.push(bitmap)
  }

  disconnect(): Promise<void> {
    this.disconnects += 1
    this.connected = false
    return Promise.resolve()
  }

  /** Roll services around this printer, with Web Bluetooth. */
  services(images: ImageDelivery = new FakeImageDelivery()): RollServices {
    return {
      hasBluetooth: () => true,
      loadPrinter: this.load,
      textInk: this.ink.paint,
      images,
    }
  }
}

/**
 * The share sheet and downloads for label images: records what was shared
 * and downloaded; `shareFails` scripts a failure.
 *
 * @example const images = new FakeImageDelivery({ canShare: true })
 */
export class FakeImageDelivery implements ImageDelivery {
  readonly shared: File[][] = []
  readonly downloaded: File[][] = []
  shareFails = false
  private readonly sharing: boolean

  constructor(options: { canShare?: boolean } = {}) {
    this.sharing = options.canShare ?? false
  }

  canShare(): boolean {
    return this.sharing
  }

  share(files: readonly File[]): Promise<"shared" | "cancelled"> {
    if (this.shareFails) return Promise.reject(new Error("share target failed"))
    this.shared.push([...files])
    return Promise.resolve("shared")
  }

  download(files: readonly File[]): void {
    this.downloaded.push([...files])
  }
}

/** Roll services without Web Bluetooth (an iPhone): images only. */
export function noBluetoothServices(images: FakeImageDelivery): RollServices {
  return {
    hasBluetooth: () => false,
    loadPrinter: () => Promise.reject(new Error("no Web Bluetooth here")),
    textInk: new BoxTextInk().paint,
    images,
  }
}
