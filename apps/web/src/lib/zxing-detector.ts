// The WebAssembly fallback decoder: barcode-detector's ponyfill of the
// Barcode Detection API on zxing-wasm (zxing-cpp, MIT). Loaded through a
// dynamic import only when the browser has no native decoder for our formats.
import { BarcodeDetector, prepareZXingModule } from "barcode-detector/ponyfill"
import decoderWasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url"

import type { DetectorConstructor } from "@/lib/barcode-decoder"

/** Emscripten module overrides: where the `.wasm` comes from. */
export type ZxingWasmSource =
  | { locateFile: (path: string, prefix: string) => string }
  | { wasmBinary: ArrayBuffer }

// zxing-wasm fetches its .wasm from jsDelivr by default: serve our own copy
// (hashed by Vite, cached by the service worker) so scanning never depends
// on a third-party CDN.
const SELF_HOSTED: ZxingWasmSource = {
  locateFile: (path, prefix) =>
    path.endsWith(".wasm") ? decoderWasmUrl : prefix + path,
}

/**
 * Instantiates zxing-wasm up front, so a decoder that can't run here (no
 * WebAssembly, the file failed to load) is known before the camera starts.
 *
 * @example const Detector = await loadZxingDetector()
 */
export async function loadZxingDetector(
  source: ZxingWasmSource = SELF_HOSTED
): Promise<DetectorConstructor> {
  if (typeof WebAssembly !== "object") {
    throw new Error(
      "zxing fallback needs WebAssembly, which this browser lacks"
    )
  }
  await prepareZXingModule({ overrides: source, fireImmediately: true })
  return BarcodeDetector
}
