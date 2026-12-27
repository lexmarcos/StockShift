import { BarcodeScanIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import { Page } from "@/components/layouts/page"
import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import { SCAN_FORMAT_LABELS } from "@/components/scanner/scan-format-labels"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import type { ScanResult } from "@/lib/barcode-decoder"

// Temporary page (paths.account.scannerTest): tries the camera scanner on a
// real phone until the inventory screens use it. Delete with its path.

type Scan = ScanResult & { id: number; at: Date }

const KEPT_SCANS = 10

const TIME = new Intl.DateTimeFormat("pt-BR", { timeStyle: "medium" })

export default function ScannerTestRoute() {
  const [open, setOpen] = useState(false)
  const [scans, setScans] = useState<Scan[]>([])

  function record(result: ScanResult) {
    setScans((previous) => [
      { ...result, id: (previous[0]?.id ?? 0) + 1, at: new Date() },
      ...previous.slice(0, KEPT_SCANS - 1),
    ])
    return "accepted" as const
  }

  return (
    <Page
      title="Testar leitor"
      description="Leia códigos de barras de produtos e etiquetas QR com a câmera. Página de teste."
      back={{ to: paths.account.root.getHref(), label: "Conta" }}
      primaryAction={
        <Button size="lg" onClick={() => setOpen(true)}>
          <HugeiconsIcon icon={BarcodeScanIcon} data-icon="inline-start" />
          Abrir leitor
        </Button>
      }
    >
      <ScanList scans={scans} />
      <BarcodeScanner
        open={open}
        onClose={() => setOpen(false)}
        onDetected={record}
      />
    </Page>
  )
}

function ScanList({ scans }: { scans: readonly Scan[] }) {
  if (scans.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed px-4 py-6 text-base text-muted-foreground">
        Nenhum código lido ainda. Toque em “Abrir leitor” e aponte a câmera para
        um produto.
      </p>
    )
  }
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-muted-foreground">
        Últimas leituras
      </h2>
      <ol className="flex flex-col overflow-hidden rounded-2xl border">
        {scans.map((scan) => (
          <li
            key={scan.id}
            className="flex flex-col gap-1 border-b px-4 py-3 last:border-b-0"
          >
            <span className="text-base font-medium break-all">
              {scan.value}
            </span>
            <span className="text-sm text-muted-foreground">
              {SCAN_FORMAT_LABELS[scan.format]} · {TIME.format(scan.at)}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
