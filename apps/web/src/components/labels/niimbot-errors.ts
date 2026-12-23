import type { PrinterFailure } from "./label-printer"

// What a Web Bluetooth or niimbluelib (0.50.1) error means for her. Read by
// name and message, not by class: the library is a lazy chunk this module
// must not pull in. The messages quoted are Chrome's and niimbluelib's own:
// - chooser closed: NotFoundError "User cancelled the requestDevice() chooser."
// - Bluetooth off: NotFoundError "Bluetooth adapter not available." (Android)
// - tap expired: SecurityError "Must be handling a user gesture to show a permission request."
// - site blocked: NotAllowedError / SecurityError (permission policy, settings)
// - link lost: ConnectionClosedError, "Channel is closed", gattserverdisconnected
// - printer refusal: PrintError with `reasonId` (PrinterErrorCode)
// - no answer: "Timeout waiting response …", "Timeout waiting print status"
// - GATT and negotiation: NetworkError, "Unable to perform initial negotiate",
//   "Unable to fetch printer info", "Suitable device characteristic not found"

type ErrorLike = { name?: unknown; message?: unknown; reasonId?: unknown }

function parts(error: unknown): { name: string; message: string } {
  const like: ErrorLike =
    typeof error === "object" && error !== null ? error : {}
  return {
    name: typeof like.name === "string" ? like.name : "",
    message: typeof like.message === "string" ? like.message : String(error),
  }
}

function printerCode(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null
  const { reasonId } = error as ErrorLike
  return typeof reasonId === "number" ? reasonId : null
}

const CONNECT_FAILURE =
  /initial negotiate|fetch printer info|characteristic|GATT|Generic Attribute/i

/**
 * @example classifyPrinterError(new DOMException("User cancelled the requestDevice() chooser.", "NotFoundError")) // { kind: "cancelled" }
 */
export function classifyPrinterError(error: unknown): PrinterFailure {
  const { name, message } = parts(error)
  const code = printerCode(error)
  if (code !== null) return { kind: "printer", code }
  if (name === "NotFoundError")
    return /cancel/i.test(message)
      ? { kind: "cancelled" }
      : { kind: "bluetooth-off" }
  if (name === "SecurityError" && /gesture/i.test(message))
    return { kind: "tap-again" }
  if (name === "SecurityError" || name === "NotAllowedError")
    return { kind: "denied" }
  if (
    name === "ConnectionClosedError" ||
    /channel is closed|disconnected/i.test(message)
  )
    return { kind: "disconnected" }
  if (name === "NetworkError" || CONNECT_FAILURE.test(message))
    return { kind: "connect" }
  if (/timeout/i.test(message)) return { kind: "timeout" }
  return { kind: "unknown", detail: `${name}: ${message}` }
}
