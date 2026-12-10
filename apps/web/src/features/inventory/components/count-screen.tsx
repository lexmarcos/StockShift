import { QrCodeIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import { QueryPage } from "@/components/feedback/query-page"
import { Page } from "@/components/layouts/page"
import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import { ScanTally } from "@/components/scanner/scan-tally"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type { Count } from "@/types/api"
import { formatMoment } from "@/utils/dates"

import { useCount } from "../api/get-count"
import { useCountScans } from "../hooks/use-count-scans"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { readCount } from "../utils/move-words"
import { CloseCountOverlay } from "./close-count-overlay"
import { MissingUnits, UnexpectedUnits } from "./count-units"
import { ReadProblems } from "./read-problems"

const BACK = { to: paths.stock.counts.getHref(), label: "Contagens" }

type Tally = {
  scanned: number
  expected: number
  missing: number
  unexpected: number
}

function countTally(count: Count): Tally {
  return {
    scanned: count.scanned_count,
    expected: count.expected_count,
    missing: count.missing.length,
    unexpected: count.unexpected.length,
  }
}

/** "12 lidas · faltam 3 · 1 não esperada", for the scanner. */
function tallyLine(tally: Tally): string {
  const parts = [readCount(tally.scanned), `faltam ${tally.missing}`]
  if (tally.unexpected > 0)
    parts.push(
      `${tally.unexpected} não ${tally.unexpected === 1 ? "esperada" : "esperadas"}`
    )
  return parts.join(" · ")
}

function TallyFacts({ tally, closed }: { tally: Tally; closed?: boolean }) {
  const facts: Array<[string, number]> = [
    ["Lidas", tally.scanned],
    ["Esperadas na loja", tally.expected],
    [closed ? "Faltaram" : "Faltando", tally.missing],
    ["Não esperadas", tally.unexpected],
  ]
  return (
    <dl
      aria-label="Resumo da contagem"
      className="grid grid-cols-2 gap-3 sm:grid-cols-4"
    >
      {facts.map(([label, value]) => (
        <div
          key={label}
          className="flex flex-col gap-0.5 rounded-xl border px-4 py-3"
        >
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="text-2xl font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** How a closed count ended, in words. */
function ClosingFacts({ count }: { count: Count }) {
  if (!count.closing) return null
  const store = count.store.name
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-base">
      {count.missing.length > 0 && (
        <li>
          {count.closing.missing === "write_off"
            ? "As que faltaram tiveram baixa por perda."
            : `As que faltaram continuaram no estoque de ${store}.`}
        </li>
      )}
      {count.closing.bring_here && (
        <li>
          As que estavam no estoque de outra loja passaram para {store} (só as
          de lojas que quem encerrou acessa).
        </li>
      )}
    </ul>
  )
}

function OpenCount({ count }: { count: Count }) {
  const user = useUser()
  const canManage = hasPermission(user, PERMISSIONS.stockManage)
  const scans = useCountScans(count.id)
  const [scanning, setScanning] = useState(false)
  const { task, key, start, overlay } = useOverlayTask<"close">()
  const tally = scans.progress
    ? {
        scanned: scans.progress.scanned_count,
        expected: scans.progress.expected_count,
        missing: scans.progress.missing_count,
        unexpected: scans.progress.unexpected_count,
      }
    : countTally(count)
  const closeScanner = () => {
    setScanning(false)
    scans.settle()
  }
  return (
    <Page
      title={`Contagem em ${count.store.name}`}
      description={`Começou em ${formatMoment(count.created_at)} · ${count.created_by.display_name}`}
      back={BACK}
      primaryAction={
        canManage && (
          <Button size="lg" onClick={() => setScanning(true)}>
            <HugeiconsIcon
              icon={QrCodeIcon}
              data-icon="inline-start"
              aria-hidden
            />
            Ler etiquetas
          </Button>
        )
      }
    >
      <TallyFacts tally={scanning ? tally : countTally(count)} />
      <ReadProblems problems={scans.problems} onRetry={scans.retry} />
      <MissingUnits title="Faltando" units={count.missing} />
      <UnexpectedUnits units={count.unexpected} />
      {canManage && (
        <Button variant="outline" size="lg" onClick={() => start("close")}>
          Encerrar contagem
        </Button>
      )}
      <BarcodeScanner
        open={scanning}
        title="Contar estoque"
        formats={["qr_code"]}
        onClose={closeScanner}
        onDetected={({ value }) => scans.read(value)}
        feedback={
          <ScanTally notice={scans.notice} verdict={scans.verdict}>
            {tallyLine(tally)}
          </ScanTally>
        }
      />
      {task === "close" && (
        <CloseCountOverlay key={key} {...overlay} count={count} />
      )}
    </Page>
  )
}

function ClosedCount({ count }: { count: Count }) {
  const closed =
    count.closed_at && count.closed_by
      ? `Encerrada em ${formatMoment(count.closed_at)} · ${count.closed_by.display_name}`
      : "Encerrada"
  return (
    <Page
      title={`Contagem em ${count.store.name}`}
      description={closed}
      back={BACK}
    >
      <TallyFacts tally={countTally(count)} closed />
      <ClosingFacts count={count} />
      <MissingUnits title="Faltaram" units={count.missing} />
      <UnexpectedUnits units={count.unexpected} />
    </Page>
  )
}

/**
 * One count. Open: the tally, "Ler etiquetas" (the camera stays open, each
 * read confirmed under it with the running tally; a label read again
 * counts once), what's missing grouped by product and what wasn't expected
 * with why, and "Encerrar contagem". Closed: read as it closed, with the
 * decision taken.
 *
 * @example <CountScreen countId={id} />
 */
export function CountScreen({ countId }: { countId: string }) {
  return (
    <QueryPage
      describe={inventoryErrorMessage}
      query={useCount(countId)}
      title="Contagem"
      back={BACK}
    >
      {(count) =>
        count.status === "open" ? (
          <OpenCount count={count} />
        ) : (
          <ClosedCount count={count} />
        )
      }
    </QueryPage>
  )
}
