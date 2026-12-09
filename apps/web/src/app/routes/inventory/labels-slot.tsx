import { PrinterIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"
import type { LabelItem } from "@/features/inventory/utils/labels"

// ============================== LABELS SLOT ==============================
// RECONCILE AT MERGE: the QR-label PDF generator (built in parallel, in its
// own feature) replaces this placeholder. The inventory screens hand it
// `LabelItem[]` — `{ code, productName, variantLabel, lotCode, expiresOn }`
// (features/inventory/utils/labels.ts) — through `renderPrintLabels` on
// `EntryDetailScreen`; only this file changes. Each label's QR payload is
// `SS1:` + `code` (LABEL_PREFIX in features/inventory/utils/unit-code.ts).
// Until then the button lists the codes, so nothing is lost.
// =========================================================================

/**
 * "Imprimir etiquetas" for the units of an entry (placeholder until the
 * label generator plugs in here).
 *
 * @example <PrintLabels labels={entryLabels(entry)} />
 */
export function PrintLabels({ labels }: { labels: LabelItem[] }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="lg" onClick={() => setOpen(true)}>
        <HugeiconsIcon
          icon={PrinterIcon}
          data-icon="inline-start"
          aria-hidden
        />
        Imprimir etiquetas ({labels.length})
      </Button>
      <ResponsiveOverlay
        open={open}
        onOpenChange={setOpen}
        title="Etiquetas"
        description="A impressão em folha de etiquetas chega em breve. Estes são os códigos de cada unidade."
      >
        <ul
          aria-label="Códigos das etiquetas"
          className="flex flex-col gap-1 pb-4"
        >
          {labels.map((label) => (
            <li
              key={label.code}
              className="flex justify-between gap-4 text-base"
            >
              <span className="min-w-0 truncate">
                {label.variantLabel
                  ? `${label.productName} · ${label.variantLabel}`
                  : label.productName}
              </span>
              <span className="font-mono tabular-nums">{label.code}</span>
            </li>
          ))}
        </ul>
      </ResponsiveOverlay>
    </>
  )
}
