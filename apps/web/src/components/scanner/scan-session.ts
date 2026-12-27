import {
  createBarcodeDecoder,
  type BarcodeDecoder,
  type DecoderSources,
  type ScanFormat,
  type ScanResult,
} from "@/lib/barcode-decoder"

import {
  cameraProblemOf,
  REAR_CAMERA,
  stopStream,
  type CameraAccess,
  type CameraProblem,
} from "./camera"
import { DuplicateFilter } from "./duplicate-filter"
import { ReadConfirmation } from "./read-confirmation"

// While a product barcode waits for more frames to agree, look again sooner,
// so confirming it isn't felt. Still longer than a camera frame lasts: two
// looks at the same picture would prove nothing.
const CONFIRM_INTERVAL_MS = 100

export type SessionStatus =
  | "starting"
  | "scanning"
  | "unsupported"
  | CameraProblem

export type ScanSessionOptions = {
  camera: CameraAccess
  decoderSources: DecoderSources
  formats: readonly ScanFormat[]
  video: HTMLVideoElement
  /** Pause between frames; one frame decodes at a time, never overlapping. */
  scanIntervalMs: number
  duplicateWindowMs: number
  now: () => number
  onStatus: (status: SessionStatus, track?: MediaStreamTrack) => void
  onResult: (result: ScanResult) => void
}

/**
 * One stretch of camera use: opens the rear camera, decodes frames until
 * `stop()`. `stop()` releases the camera even if it is still being granted
 * (a stream that arrives after `stop()` is stopped on arrival).
 *
 * @example const session = startScanSession(options); …; session.stop()
 */
export function startScanSession(options: ScanSessionOptions): {
  stop: () => void
} {
  const session = new ScanSession(options)
  void session.run()
  return { stop: () => session.stop() }
}

class ScanSession {
  private stopped = false
  private stream: MediaStream | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly duplicates: DuplicateFilter
  private readonly confirmation = new ReadConfirmation()
  private readonly options: ScanSessionOptions

  constructor(options: ScanSessionOptions) {
    this.options = options
    this.duplicates = new DuplicateFilter(options.duplicateWindowMs)
  }

  async run(): Promise<void> {
    const { formats, decoderSources } = this.options
    this.options.onStatus("starting")
    // Both at once: on an iPhone the permission prompt hides the decoder's
    // download.
    const decoder = createBarcodeDecoder(formats, decoderSources)
    const stream = await this.openCamera()
    if (!stream) return
    const ready = await decoder
    if (this.stopped) return
    if (!ready) {
      this.release()
      this.options.onStatus("unsupported")
      return
    }
    this.show(stream)
    this.scanEvery(ready)
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.timer)
    this.release()
  }

  private async openCamera(): Promise<MediaStream | null> {
    try {
      const stream = await this.options.camera.getUserMedia(REAR_CAMERA)
      if (this.stopped) {
        stopStream(stream)
        return null
      }
      this.stream = stream
      return stream
    } catch (error) {
      if (!this.stopped) this.options.onStatus(cameraProblemOf(error))
      return null
    }
  }

  private show(stream: MediaStream): void {
    const { video, onStatus } = this.options
    video.srcObject = stream
    // `autoPlay muted playsInline` usually suffice; play() covers browsers
    // that wait for it. A rejection here only means "not yet".
    video.play()?.catch(() => {})
    const [track] = stream.getVideoTracks()
    // Another app took the camera, or the OS cut it off.
    track?.addEventListener("ended", () => {
      if (!this.stopped) onStatus("busy")
    })
    onStatus("scanning", track)
  }

  private scanEvery(decoder: BarcodeDecoder): void {
    const tick = async () => {
      if (this.stopped) return
      await this.scanFrame(decoder)
      if (!this.stopped) {
        this.timer = setTimeout(() => void tick(), this.nextPause())
      }
    }
    this.timer = setTimeout(() => void tick(), this.options.scanIntervalMs)
  }

  private nextPause(): number {
    const { scanIntervalMs, now } = this.options
    if (!this.confirmation.isPending(now())) return scanIntervalMs
    return Math.min(scanIntervalMs, CONFIRM_INTERVAL_MS)
  }

  private async scanFrame(decoder: BarcodeDecoder): Promise<void> {
    let results: ScanResult[]
    try {
      results = await decoder.detect(this.options.video)
    } catch {
      return // frame not ready yet (video still starting)
    }
    const now = this.options.now()
    for (const result of this.confirmation.confirm(results, now)) {
      const key = `${result.format}:${result.value}`
      if (this.stopped || !this.duplicates.isNew(key, now)) {
        continue
      }
      this.options.onResult(result)
    }
  }

  private release(): void {
    if (this.stream) stopStream(this.stream)
    this.stream = null
    if (this.options.video.srcObject) this.options.video.srcObject = null
  }
}
