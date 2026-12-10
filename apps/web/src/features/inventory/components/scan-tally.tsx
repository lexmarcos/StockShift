import type { ReactNode } from "react"

/**
 * What the scanner shows under the camera while she keeps reading: the
 * running tally, the last verdict, and why the last read wasn't taken (in
 * words, never color alone).
 *
 * @example <BarcodeScanner … feedback={<ScanTally notice={notice}>3 unidades na lista</ScanTally>} />
 */
export function ScanTally(props: {
  notice?: string | null
  verdict?: string | null
  children: ReactNode
}) {
  return (
    <div aria-live="polite" className="flex flex-col gap-1">
      <p className="text-base font-medium tabular-nums">{props.children}</p>
      {props.verdict && <p className="text-base">{props.verdict}</p>}
      {props.notice && (
        <p className="text-base font-medium text-destructive">{props.notice}</p>
      )}
    </div>
  )
}
