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
import type { Transfer } from "@/types/api"
import { formatMoment } from "@/utils/dates"

import { useStores } from "../api/get-stores"
import { useTransfer } from "../api/get-transfer"
import { useReceiveUnits } from "../hooks/use-receive-units"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import {
  TRANSFER_STATES,
  transferProgress,
  transferStatusWords,
} from "../utils/move-words"
import { CompleteTransferOverlay } from "./complete-transfer-overlay"
import { ReadProblems } from "./read-problems"
import { UnitLineRow } from "./unit-line-row"

const BACK = { to: paths.stock.transfers.getHref(), label: "Transferências" }

/** Who sent it, when; who completed it and what happened to the rest. */
function TransferFacts({ transfer }: { transfer: Transfer }) {
  const origin = transfer.from_store.name
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-base">
      <dt className="text-muted-foreground">Saiu</dt>
      <dd className="tabular-nums">
        {formatMoment(transfer.created_at)} · {transfer.created_by.display_name}
      </dd>
      {transfer.completed_at && transfer.completed_by && (
        <>
          <dt className="text-muted-foreground">Concluída</dt>
          <dd className="tabular-nums">
            {formatMoment(transfer.completed_at)} ·{" "}
            {transfer.completed_by.display_name}
          </dd>
        </>
      )}
      {transfer.missing && (
        <>
          <dt className="text-muted-foreground">Não chegaram</dt>
          <dd>
            {transfer.missing === "return"
              ? `Voltaram para ${origin}`
              : `Foram perdidas (baixa em ${origin})`}
          </dd>
        </>
      )}
      {transfer.note && (
        <>
          <dt className="text-muted-foreground">Observação</dt>
          <dd>{transfer.note}</dd>
        </>
      )}
    </dl>
  )
}

function UnitsByState({ transfer }: { transfer: Transfer }) {
  return TRANSFER_STATES.map(({ state, title }) => {
    const units = transfer.units.filter((unit) => unit.state === state)
    if (units.length === 0) return null
    const headingId = `transfer-${state}`
    return (
      <section
        key={state}
        aria-labelledby={headingId}
        className="flex flex-col gap-3"
      >
        <h2 id={headingId} className="text-lg font-medium">
          {title} ({units.length})
        </h2>
        <ul
          aria-label={title}
          className="flex flex-col overflow-hidden rounded-2xl border"
        >
          {units.map((unit) => (
            <UnitLineRow key={unit.code} unit={unit} />
          ))}
        </ul>
      </section>
    )
  })
}

/** The destination's side: "Receber unidades" (camera stays open) and "Concluir transferência". */
function useDestinationSide(transfer: Transfer) {
  const user = useUser()
  const stores = useStores()
  const atDestination =
    stores.data?.some((store) => store.id === transfer.to_store.id) ?? false
  return (
    transfer.status === "in_transit" &&
    atDestination &&
    hasPermission(user, PERMISSIONS.stockManage)
  )
}

function TransferContent({ transfer }: { transfer: Transfer }) {
  const receives = useDestinationSide(transfer)
  const receipt = useReceiveUnits(transfer.id)
  const [scanning, setScanning] = useState(false)
  const { task, key, start, overlay } = useOverlayTask<"complete">()
  const left = transfer.units.filter((u) => u.state === "in_transit").length
  const close = () => {
    setScanning(false)
    receipt.settle()
  }
  return (
    <Page
      title={`${transfer.from_store.name} → ${transfer.to_store.name}`}
      tabTitle="Transferência"
      description={`${transferStatusWords(transfer.status)} · ${transferProgress(countStates(transfer))}`}
      back={BACK}
      primaryAction={
        receives &&
        left > 0 && (
          <Button size="lg" onClick={() => setScanning(true)}>
            <HugeiconsIcon
              icon={QrCodeIcon}
              data-icon="inline-start"
              aria-hidden
            />
            Receber unidades
          </Button>
        )
      }
    >
      <TransferFacts transfer={transfer} />
      {transfer.status === "in_transit" && !receives && (
        <p className="text-base text-muted-foreground">
          Quem está em {transfer.to_store.name} confirma a chegada de cada
          unidade lendo a etiqueta.
        </p>
      )}
      <ReadProblems problems={receipt.problems} onRetry={receipt.retry} />
      <UnitsByState transfer={transfer} />
      {receives && (
        <Button variant="outline" size="lg" onClick={() => start("complete")}>
          Concluir transferência
        </Button>
      )}
      <BarcodeScanner
        open={scanning}
        title="Receber unidades"
        formats={["qr_code"]}
        onClose={close}
        onDetected={({ value }) => receipt.read(value)}
        feedback={
          <ScanTally notice={receipt.notice} verdict={receipt.verdict}>
            {transferProgress(countStates(transfer))}
          </ScanTally>
        }
      />
      {task === "complete" && (
        <CompleteTransferOverlay key={key} {...overlay} transfer={transfer} />
      )}
    </Page>
  )
}

function countStates(transfer: Transfer) {
  const count = (state: string) =>
    transfer.units.filter((unit) => unit.state === state).length
  return {
    in_transit: count("in_transit"),
    received: count("received"),
    returned: count("returned"),
    lost: count("lost"),
  }
}

/**
 * One transfer: both stores, who sent it and when, its units by where they
 * stand (a caminho, recebidas, devolvidas, perdidas). At the destination,
 * with `stock.manage`: "Receber unidades" (each label read is confirmed on
 * its line; one not in the transfer is listed with its message) and
 * "Concluir transferência".
 *
 * @example <TransferDetailScreen transferId={id} />
 */
export function TransferDetailScreen({ transferId }: { transferId: string }) {
  return (
    <QueryPage
      describe={inventoryErrorMessage}
      query={useTransfer(transferId)}
      title="Transferência"
      back={BACK}
    >
      {(transfer) => <TransferContent transfer={transfer} />}
    </QueryPage>
  )
}
