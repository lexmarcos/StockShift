import { useCallback, useEffect, useRef, useState } from "react"

import { usePageVisible } from "@/hooks/use-page-visible"
import type {
  DecoderSources,
  ScanFormat,
  ScanResult,
} from "@/lib/barcode-decoder"

import {
  hasTorch,
  setTorch,
  type CameraAccess,
  type CameraProblem,
} from "./camera"
import type { ReadVerdict } from "./read-verdict"
import { startScanSession, type SessionStatus } from "./scan-session"

export type ScannerStatus = SessionStatus

/**
 * Who takes the codes. A screen that keeps reading answers each one, at
 * once or after a lookup (the camera goes on meanwhile). One that takes a
 * single code and closes (`once`) judges it on the spot: only the first
 * read counts, and it is reported after its mark was seen.
 */
export type ReadTaker =
  | {
      once?: false
      onDetected: (result: ScanResult) => ReadVerdict | Promise<ReadVerdict>
    }
  | {
      once: true
      judge: (result: ScanResult) => ReadVerdict
      onDetected: (result: ScanResult) => void
    }

export type UseBarcodeScannerOptions = {
  /** Camera on while true (the scanner is open) and the page is visible. */
  active: boolean
  formats: readonly ScanFormat[]
  taker: ReadTaker
  /** `browserCamera()` in the app; a problem string when there is no camera to ask. */
  camera: CameraAccess | CameraProblem
  decoderSources: DecoderSources
  scanIntervalMs?: number
  duplicateWindowMs?: number
  now?: () => number
  /** The buzz of a verdict (see `read-haptics.tsx`). */
  vibrate: (verdict: ReadVerdict) => void
}

// ~5 frames a second: quick enough to feel instant, light on old phones.
const SCAN_INTERVAL_MS = 200
const DUPLICATE_WINDOW_MS = 2000
const READ_FLASH_MS = 700
/** A refusal stays longer; the next read replaces it at once. */
const REFUSED_FLASH_MS = 1500
/** Long enough to see the mark, too short to wait for. */
const ONCE_HOLD_MS = 450

/** What to scan for; a new object (same formats) is "Tentar de novo". */
type ScanRequest = { formats: readonly ScanFormat[] }

/**
 * Camera + decoding loop for `BarcodeScanner`. The camera is released (every
 * track stopped) when `active` turns false, the page is hidden or the
 * component unmounts, and reopened when the page comes back.
 *
 * @example const scanner = useBarcodeScanner({ active: open, formats, taker: { onDetected }, vibrate, camera: browserCamera(), decoderSources: browserDecoderSources() })
 */
export function useBarcodeScanner(options: UseBarcodeScannerOptions) {
  const visible = usePageVisible()
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const [sessionStatus, setSessionStatus] = useState<ScannerStatus>("starting")
  const [track, setTrack] = useState<MediaStreamTrack | null>(null)
  const { current: scanRequest, retry } = useScanRequest(options.formats)
  const {
    show: showRead,
    judge: showVerdict,
    clear: clearRead,
    ...feedback
  } = useReadFeedback()
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
  })

  const { active, camera, decoderSources } = options
  useEffect(() => {
    if (!active || !visible || !video || typeof camera === "string") {
      return undefined
    }
    clearRead() // what an earlier opening read isn't news here
    const report = reporter(
      (result) => void latest.current.taker.onDetected(result)
    )
    // An answer that comes once the camera is off has nobody to tell.
    let live = true
    const judged = (result: ScanResult, verdict: ReadVerdict) => {
      if (!live) return
      latest.current.vibrate(verdict)
      showVerdict(result, verdict)
    }
    const session = startScanSession({
      camera,
      decoderSources,
      formats: scanRequest.formats,
      video,
      scanIntervalMs: latest.current.scanIntervalMs ?? SCAN_INTERVAL_MS,
      duplicateWindowMs:
        latest.current.duplicateWindowMs ?? DUPLICATE_WINDOW_MS,
      now: latest.current.now ?? Date.now,
      onStatus: (next, nextTrack) => {
        setSessionStatus(next)
        setTrack(nextTrack ?? null)
      },
      onResult: (result) => {
        if (report.isHolding()) return
        showRead(result)
        const { taker } = latest.current
        if (taker.once) {
          judged(result, taker.judge(result))
          report.after(ONCE_HOLD_MS, result)
          return
        }
        void Promise.resolve(taker.onDetected(result)).then((verdict) =>
          judged(result, verdict)
        )
      },
    })
    return () => {
      live = false
      session.stop()
      report.cancel()
      setTrack(null)
      setSessionStatus("starting")
    }
  }, [
    active,
    visible,
    video,
    camera,
    decoderSources,
    scanRequest,
    showRead,
    showVerdict,
    clearRead,
  ])

  return {
    status: typeof camera === "string" ? camera : sessionStatus,
    videoRef: setVideo,
    ...feedback,
    torch: useTorch(track),
    retry,
  }
}

/** The formats as a value that changes only when they do, or on retry. */
function useScanRequest(formats: readonly ScanFormat[]) {
  const [current, setCurrent] = useState<ScanRequest>({ formats })
  if (current.formats.join() !== formats.join()) setCurrent({ formats })
  const retry = useCallback(
    () => setCurrent((previous) => ({ ...previous })),
    []
  )
  return { current, retry }
}

/** Reports the one read of a `once` scanner a moment later, unless cancelled. */
function reporter(onDetected: (result: ScanResult) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    /** From the first read on: whatever else is in view doesn't count. */
    isHolding: () => timer !== undefined,
    after: (ms: number, result: ScanResult) => {
      timer = setTimeout(() => onDetected(result), ms)
    },
    cancel: () => clearTimeout(timer),
  }
}

/** A code read, and what the screen made of it once it said so. */
export type LastRead = { result: ScanResult; verdict: ReadVerdict | null }

/**
 * `justRead` is true for a moment after each read, `verdict` is there for a
 * moment after each verdict; `readCount` counts the reads. A new read takes
 * the last mark away, so it never seems to be about the new code.
 */
function useReadFeedback() {
  const [last, setLast] = useState<LastRead | null>(null)
  const [readCount, setReadCount] = useState(0)
  const [justRead, setJustRead] = useState(false)
  const [verdict, setVerdict] = useState<ReadVerdict | null>(null)
  const readFlash = useFlash<boolean>(setJustRead, false)
  const verdictFlash = useFlash<ReadVerdict | null>(setVerdict, null)
  const show = useCallback(
    (result: ScanResult) => {
      setLast({ result, verdict: null })
      setReadCount((count) => count + 1)
      readFlash(true, READ_FLASH_MS)
      verdictFlash(null, 0)
    },
    [readFlash, verdictFlash]
  )
  const judge = useCallback(
    (result: ScanResult, said: ReadVerdict) => {
      setLast({ result, verdict: said })
      verdictFlash(said, said === "refused" ? REFUSED_FLASH_MS : READ_FLASH_MS)
    },
    [verdictFlash]
  )
  const clear = useCallback(() => {
    setLast(null)
    setReadCount(0)
    readFlash(false, 0)
    verdictFlash(null, 0)
  }, [readFlash, verdictFlash])
  return { last, readCount, justRead, verdict, show, judge, clear }
}

/** Sets a state for `ms`, then back to `rest`; the last call wins. */
function useFlash<T>(set: (value: T) => void, rest: T) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return useCallback(
    (value: T, ms: number) => {
      clearTimeout(timer.current)
      set(value)
      if (value !== rest) timer.current = setTimeout(() => set(rest), ms)
    },
    [set, rest]
  )
}

/** Flashlight switch for the live track, when its camera has one. */
function useTorch(track: MediaStreamTrack | null) {
  const [on, setOn] = useState(false)
  const [forTrack, setForTrack] = useState(track)
  // A new track (camera reopened) starts with the light off.
  if (forTrack !== track) {
    setForTrack(track)
    setOn(false)
  }
  const toggle = useCallback(() => {
    if (!track) return
    const next = !on
    setTorch(track, next).then(
      () => setOn(next),
      (error: unknown) => console.warn("torch switch failed", error)
    )
  }, [track, on])
  return { available: hasTorch(track ?? undefined), on, toggle }
}
