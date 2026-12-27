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
import { startScanSession, type SessionStatus } from "./scan-session"

export type ScannerStatus = SessionStatus

export type UseBarcodeScannerOptions = {
  /** Camera on while true (the scanner is open) and the page is visible. */
  active: boolean
  formats: readonly ScanFormat[]
  onDetected: (result: ScanResult) => void
  /** `browserCamera()` in the app; a problem string when there is no camera to ask. */
  camera: CameraAccess | CameraProblem
  decoderSources: DecoderSources
  scanIntervalMs?: number
  duplicateWindowMs?: number
  now?: () => number
  /** The buzz of a read (see `read-haptics.tsx`). */
  vibrate: () => void
  /**
   * For a screen that takes one code and closes: only the first read
   * counts, and it is reported after the check mark was seen.
   */
  once?: boolean
}

// ~5 frames a second: quick enough to feel instant, light on old phones.
const SCAN_INTERVAL_MS = 200
const DUPLICATE_WINDOW_MS = 2000
const READ_FLASH_MS = 700
/** Long enough to see the check mark, too short to wait for. */
const ONCE_HOLD_MS = 450

/** What to scan for; a new object (same formats) is "Tentar de novo". */
type ScanRequest = { formats: readonly ScanFormat[] }

/**
 * Camera + decoding loop for `BarcodeScanner`. The camera is released (every
 * track stopped) when `active` turns false, the page is hidden or the
 * component unmounts, and reopened when the page comes back.
 *
 * @example const scanner = useBarcodeScanner({ active: open, formats, onDetected, camera: browserCamera(), decoderSources: browserDecoderSources() })
 */
export function useBarcodeScanner(options: UseBarcodeScannerOptions) {
  const visible = usePageVisible()
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const [sessionStatus, setSessionStatus] = useState<ScannerStatus>("starting")
  const [track, setTrack] = useState<MediaStreamTrack | null>(null)
  const { current: scanRequest, retry } = useScanRequest(options.formats)
  const { show: showRead, clear: clearRead, ...feedback } = useReadFeedback()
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
    const report = reporter((result) => latest.current.onDetected(result))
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
        latest.current.vibrate()
        showRead(result)
        if (latest.current.once) report.after(ONCE_HOLD_MS, result)
        else latest.current.onDetected(result)
      },
    })
    return () => {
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

/** `justRead` is true for a moment after each read; `readCount` counts them. */
function useReadFeedback() {
  const [lastResult, setLastResult] = useState<ScanResult | null>(null)
  const [readCount, setReadCount] = useState(0)
  const [justRead, setJustRead] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const show = useCallback((result: ScanResult) => {
    setLastResult(result)
    setReadCount((count) => count + 1)
    setJustRead(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setJustRead(false), READ_FLASH_MS)
  }, [])
  const clear = useCallback(() => {
    setLastResult(null)
    setReadCount(0)
    setJustRead(false)
  }, [])
  return { lastResult, readCount, justRead, show, clear }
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
