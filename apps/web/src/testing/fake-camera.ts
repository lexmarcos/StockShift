import type { CameraAccess } from "@/components/scanner/camera"
import type {
  DecoderSources,
  DetectorConstructor,
  RawDetection,
  ScanFormat,
} from "@/lib/barcode-decoder"

/**
 * A camera track that records `stop()` (the camera light going off) and
 * torch switches. `torch: true` makes it report a flashlight.
 *
 * @example const track = new FakeMediaStreamTrack({ torch: true })
 */
export class FakeMediaStreamTrack
  extends EventTarget
  implements MediaStreamTrack
{
  contentHint = ""
  enabled = true
  readonly id = crypto.randomUUID()
  readonly kind = "video"
  readonly label = "Câmera traseira (falsa)"
  readonly muted = false
  onended = null
  onmute = null
  onunmute = null
  readyState: MediaStreamTrackState = "live"
  readonly appliedTorch: boolean[] = []
  private readonly torch: boolean

  constructor({ torch = false }: { torch?: boolean } = {}) {
    super()
    this.torch = torch
  }

  get stopped(): boolean {
    return this.readyState === "ended"
  }

  stop(): void {
    this.readyState = "ended"
  }

  /** The OS cut the camera off (another app took it). */
  end(): void {
    this.readyState = "ended"
    this.dispatchEvent(new Event("ended"))
  }

  getCapabilities(): MediaTrackCapabilities {
    const capabilities: MediaTrackCapabilities & { torch?: boolean } = {}
    if (this.torch) capabilities.torch = true
    return capabilities
  }

  applyConstraints(constraints?: MediaTrackConstraints): Promise<void> {
    for (const set of constraints?.advanced ?? []) {
      if ("torch" in set) this.appliedTorch.push(set.torch === true)
    }
    return Promise.resolve()
  }

  clone(): MediaStreamTrack {
    return new FakeMediaStreamTrack({ torch: this.torch })
  }

  getConstraints(): MediaTrackConstraints {
    return {}
  }

  getSettings(): MediaTrackSettings {
    return {}
  }
}

/** A stream with one video track. */
export class FakeMediaStream extends EventTarget implements MediaStream {
  readonly id = crypto.randomUUID()
  onaddtrack = null
  onremovetrack = null
  readonly track: FakeMediaStreamTrack

  constructor(track: FakeMediaStreamTrack) {
    super()
    this.track = track
  }

  get active(): boolean {
    return !this.track.stopped
  }

  getTracks(): MediaStreamTrack[] {
    return [this.track]
  }

  getVideoTracks(): MediaStreamTrack[] {
    return [this.track]
  }

  getAudioTracks(): MediaStreamTrack[] {
    return []
  }

  getTrackById(id: string): MediaStreamTrack | null {
    return id === this.track.id ? this.track : null
  }

  addTrack(): void {
    throw new Error("FakeMediaStream has a fixed single video track")
  }

  removeTrack(): void {
    throw new Error("FakeMediaStream has a fixed single video track")
  }

  clone(): MediaStream {
    return new FakeMediaStream(this.track)
  }
}

type Outcome =
  | { kind: "grant"; torch: boolean }
  | { kind: "fail"; errorName: string }
  | { kind: "hold" }

/**
 * Named fake for `navigator.mediaDevices`: grants a fake rear camera, or
 * fails with a DOMException name, or holds the answer (a permission prompt
 * still open) until `release()`. Keeps every stream it handed out.
 *
 * @example
 * const camera = new FakeCamera()
 * camera.failWith("NotAllowedError")
 */
export class FakeCamera implements CameraAccess {
  readonly streams: FakeMediaStream[] = []
  readonly requests: MediaStreamConstraints[] = []
  private outcome: Outcome = { kind: "grant", torch: false }
  private held: Array<() => void> = []

  grant({ torch = false }: { torch?: boolean } = {}): void {
    this.outcome = { kind: "grant", torch }
  }

  failWith(errorName: string): void {
    this.outcome = { kind: "fail", errorName }
  }

  hold(): void {
    this.outcome = { kind: "hold" }
  }

  /** Answers the held requests with a stream (the user tapped "Permitir"). */
  release(): void {
    this.outcome = { kind: "grant", torch: false }
    for (const resolve of this.held.splice(0)) resolve()
  }

  get latest(): FakeMediaStream | undefined {
    return this.streams.at(-1)
  }

  /** Streams whose camera is still on. */
  get live(): FakeMediaStream[] {
    return this.streams.filter((stream) => stream.active)
  }

  async getUserMedia(
    constraints: MediaStreamConstraints
  ): Promise<MediaStream> {
    this.requests.push(constraints)
    if (this.outcome.kind === "hold") {
      await new Promise<void>((resolve) => this.held.push(resolve))
    }
    if (this.outcome.kind === "fail") {
      throw new DOMException("fake camera failure", this.outcome.errorName)
    }
    const torch = this.outcome.kind === "grant" && this.outcome.torch
    const stream = new FakeMediaStream(new FakeMediaStreamTrack({ torch }))
    this.streams.push(stream)
    return stream
  }
}

/**
 * Named fake decoder: every frame "shows" `inView` (raw detections, so the
 * app's check-digit and format rules still apply). `supported: false`
 * stands for a browser where no decoder can run.
 *
 * @example
 * const reader = new FakeBarcodeReader()
 * reader.show({ format: "ean_13", rawValue: "7891234567895" })
 */
export class FakeBarcodeReader {
  inView: RawDetection[] = []
  private upcoming: RawDetection[][] = []
  frames = 0
  supported = true

  show(...detections: RawDetection[]): void {
    this.inView = detections
  }

  /** The next frames, one each; `inView` shows again after them. */
  showFrames(...frames: RawDetection[][]): void {
    this.upcoming = frames
  }

  /** What the frame being decoded shows. */
  nextFrame(): RawDetection[] {
    this.frames += 1
    return this.upcoming.shift() ?? this.inView
  }

  sources(): DecoderSources {
    const detector = this.detectorClass()
    return {
      loadFallback: () =>
        this.supported
          ? Promise.resolve(detector)
          : Promise.reject(new Error("fake: no decoder can run here")),
    }
  }

  private detectorClass(): DetectorConstructor {
    // oxlint-disable-next-line typescript/no-this-alias -- the class below reads the reader's current script
    const reader = this
    return class FakeDetector {
      static getSupportedFormats(): Promise<readonly ScanFormat[]> {
        return Promise.resolve(["qr_code", "ean_13", "ean_8", "upc_a", "itf"])
      }

      detect(): Promise<RawDetection[]> {
        return Promise.resolve(reader.nextFrame())
      }
    }
  }
}
