// Lets `style` set CSS custom properties (`style={{ "--sidebar-width": "16rem" }}`)
// without a type assertion, which oxlint's no-unsafe-type-assertion forbids.
import type { CSSProperties as _CSSProperties } from "react"

declare module "react" {
  interface CSSProperties {
    [variable: `--${string}`]: string | number | undefined
  }
}
