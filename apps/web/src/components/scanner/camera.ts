// Rear-camera access for the scanner, behind a small interface so tests give
// a fake camera (`testing/fake-camera.ts`) instead of the real
// `navigator.mediaDevices`.

/** The part of `navigator.mediaDevices` the scanner uses. */
export type CameraAccess = {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>
}

/** Why the camera isn't showing, in the user's terms (see `scanner-status.tsx`). */
export type CameraProblem = "denied" | "no-camera" | "busy" | "insecure"

// Rear camera; 720p is plenty for a barcode and keeps decoding fast on old
// phones. `ideal`, not `exact`: a laptop with only a front camera still works.
export const REAR_CAMERA: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: { ideal: "environment" },
    width: { ideal: 1280 },
    height: { ideal: 720 },
  },
}

const PROBLEM_BY_ERROR: Record<string, CameraProblem> = {
  NotAllowedError: "denied",
  SecurityError: "denied",
  NotFoundError: "no-camera",
  OverconstrainedError: "no-camera",
  NotReadableError: "busy",
  AbortError: "busy",
}

/**
 * What a `getUserMedia` rejection means for the person holding the phone.
 *
 * @example cameraProblemOf(new DOMException("denied", "NotAllowedError")) // "denied"
 */
export function cameraProblemOf(error: unknown): CameraProblem {
  // By name, not `instanceof`: DOMException isn't an Error subclass everywhere.
  const name =
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    typeof error.name === "string"
      ? error.name
      : ""
  return PROBLEM_BY_ERROR[name] ?? "busy"
}

/**
 * The browser's camera, or why there is none before even asking: browsers
 * only expose `mediaDevices` on HTTPS (or localhost).
 *
 * @example const camera = browserCamera(); if (typeof camera === "string") show(camera)
 */
export function browserCamera(): CameraAccess | CameraProblem {
  if (!window.isSecureContext) return "insecure"
  // Typed as always present, but missing in old browsers and some webviews.
  const devices = navigator.mediaDevices as MediaDevices | undefined
  if (!devices?.getUserMedia) return "no-camera"
  return devices
}

/** Stops every track, so the camera light goes off. */
export function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop()
}

type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean }
type TorchConstraints = MediaTrackConstraintSet & { torch?: boolean }

/**
 * Whether the track's camera has a flashlight the page may switch (Android
 * Chrome; not exposed by iPhone browsers at the time of writing).
 *
 * @example if (hasTorch(stream.getVideoTracks()[0])) showTorchButton()
 */
export function hasTorch(track: MediaStreamTrack | undefined): boolean {
  if (!track || typeof track.getCapabilities !== "function") return false
  const capabilities: TorchCapabilities = track.getCapabilities()
  return capabilities.torch === true
}

/** @example await setTorch(track, true) */
export async function setTorch(
  track: MediaStreamTrack,
  on: boolean
): Promise<void> {
  const torch: TorchConstraints = { torch: on }
  await track.applyConstraints({ advanced: [torch] })
}
