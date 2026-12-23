import type { ReactNode } from "react"

/**
 * What the scanner shows under the camera while she keeps reading: the
 * running tally, the last verdict, why the last read wasn't taken (in
 * words, never color alone) and, when there is one, what to do about it
 * right there (`action`, e.g. "Cadastrar agora").
 *
 * @example <BarcodeScanner … feedback={<ScanTally notice={notice}>3 unidades na lista</ScanTally>} />
 */
export function ScanTally(props: {
  notice?: string | null
  verdict?: string | null
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex flex-col items-start gap-2">
      <div aria-live="polite" className="flex flex-col gap-1">
        <p className="text-base font-medium tabular-nums">{props.children}</p>
        {props.verdict && <p className="text-base">{props.verdict}</p>}
        {props.notice && (
          <p className="text-base font-medium text-destructive">
            {props.notice}
          </p>
        )}
      </div>
      {props.action}
    </div>
  )
}
