import { cn } from "cn"
import type { ReactNode } from "react"

import type { ReadOutcome } from "./read-verdict"
import { VerdictMark } from "./verdict-mark"

/**
 * What the scanner shows under the camera while she keeps reading: the
 * running tally, what the screen did with the last read (a refusal by its
 * own mark, color and words) and, when there is one, what to do about it
 * right there (`action`, e.g. "Cadastrar agora").
 *
 * @example <BarcodeScanner … feedback={<ScanTally last={scans.outcome}>3 unidades na lista</ScanTally>} />
 */
export function ScanTally(props: {
  last: ReadOutcome | null
  action?: ReactNode
  children: ReactNode
}) {
  const { last } = props
  return (
    <div className="flex flex-col items-start gap-2">
      <div aria-live="polite" className="flex flex-col gap-1">
        <p className="text-base font-medium tabular-nums">{props.children}</p>
        {last && (
          <div className="flex items-start gap-2">
            <VerdictMark verdict={last.verdict} className="size-6" />
            <p
              className={cn(
                "text-base",
                last.verdict === "refused" && "font-medium text-destructive"
              )}
            >
              {last.text}
            </p>
          </div>
        )}
      </div>
      {props.action}
    </div>
  )
}
