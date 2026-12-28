import { QrCodeIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useState, type ReactNode } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { ProblemAlert } from "@/components/feedback/problem-alert"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import { ScanTally } from "@/components/scanner/scan-tally"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useFocusFirstProblem } from "@/hooks/use-focus-first-problem"
import { useUser } from "@/lib/auth"
import { useCurrentStore } from "@/lib/current-store"
import { earlierRecordId } from "@/lib/sent-request"
import type { Store, StoreRef } from "@/types/api"
import { unitCount } from "@/utils/variant-words"

import { useTransferDestinations } from "../api/get-transfer-destinations"
import { useBlockedCodes } from "../hooks/use-blocked-codes"
import { useListReads } from "../hooks/use-list-reads"
import { useSubmitTransfer } from "../hooks/use-submit-transfer"
import {
  useTransferDraft,
  type ChangeTransferDraft,
} from "../hooks/use-transfer-draft"
import {
  inventoryErrorMessage,
  UNCERTAIN_TRANSFER,
  unitConflict,
} from "../utils/describe-inventory-error"
import {
  addTransferCode,
  chooseOrigin,
  MAX_TRANSFER_UNITS,
  removeTransferCode,
  type TransferDraft,
} from "../utils/transfer-draft"
import { BatchUnitRow } from "./batch-unit-row"
import { DestinationPicker } from "./destination-picker"
import { EarlierTransferNotice } from "./earlier-transfer-notice"
import { NoStores } from "./no-stores"
import { StorePicker } from "./store-picker"

const BACK = { to: paths.stock.transfers.getHref(), label: "Transferências" }
const TITLE = "Nova transferência"
const TRANSFER_LIMIT = {
  most: MAX_TRANSFER_UNITS,
  words: "No máximo 200 unidades por transferência.",
}

/**
 * Fills what has one answer: the origin (kept while still in use, else the
 * current store), the only other store as destination. A draft awaiting
 * "Tentar de novo" keeps what was sent.
 */
function useRouteDefaults(
  stores: readonly Store[],
  destinations: readonly StoreRef[],
  draft: TransferDraft,
  change: ChangeTransferDraft,
  currentId: string | null
) {
  useEffect(() => {
    if (draft.uncertain) return
    const kept = stores.find((s) => s.id === draft.fromStoreId)
    const from = kept?.id ?? currentId
    const others = destinations.filter((s) => s.id !== from)
    const keptTo = others.find((s) => s.id === draft.toStoreId)
    const to = (keptTo ?? (others.length === 1 ? others[0] : null))?.id
    if (
      (from ?? null) === draft.fromStoreId &&
      (to ?? null) === draft.toStoreId
    )
      return
    change((d) => ({ ...d, fromStoreId: from ?? null, toStoreId: to ?? null }))
  }, [stores, destinations, draft, change, currentId])
}

/** What's missing before "Transferir", after a first try. */
function draftProblem(draft: TransferDraft): string | null {
  if (draft.fromStoreId === null)
    return "Escolha de qual loja as unidades saem."
  if (draft.toStoreId === null) return "Escolha para qual loja as unidades vão."
  if (draft.codes.length === 0)
    return "Leia a etiqueta de cada unidade que vai na transferência."
  return null
}

function TransferForm(props: {
  stores: readonly Store[]
  destinations: readonly StoreRef[]
}) {
  const user = useUser()
  const currentId = useCurrentStore().store?.id ?? null
  const { draft, change, settle } = useTransferDraft(user.user_id, currentId)
  useRouteDefaults(props.stores, props.destinations, draft, change, currentId)
  const [scanning, setScanning] = useState(false)
  const [tried, setTried] = useState(false)
  // Times "Transferir" couldn't go on: what stops it gets the focus.
  const [stopped, setStopped] = useState(0)
  const form = useFocusFirstProblem(stopped)
  const blocked = useBlockedCodes()
  const submission = useSubmitTransfer({
    draft,
    change,
    settle,
    currentStoreId: currentId,
  })
  const stop = () => setStopped((n) => n + 1)
  const blockedCount = blocked.countIn(draft.codes)
  const problem = tried ? draftProblem(draft) : null
  const send = () => {
    setTried(true)
    if (draftProblem(draft) !== null) return stop()
    if (blockedCount > 0 && !draft.uncertain) return stop()
    submission.submit(stop)
  }
  const reads = useListReads({
    storeId: draft.fromStoreId,
    codes: draft.codes,
    add: (code) => change((d) => addTransferCode(d, code)),
    limit: TRANSFER_LIMIT,
  })
  const remove = (code: string) => {
    if (unitConflict(submission.error)?.code === code) submission.reset()
    blocked.forget(code)
    change((d) => removeTransferCode(d, code))
  }
  const count = draft.codes.length
  return (
    <Page
      title={TITLE}
      back={BACK}
      primaryAction={
        <PendingButton
          pending={submission.pending}
          label={
            draft.uncertain
              ? "Tentar de novo"
              : count > 0
                ? `Transferir ${unitCount(count)}`
                : "Transferir"
          }
          pendingLabel="Transferindo"
          onClick={send}
        />
      }
    >
      <div ref={form} className="flex flex-col gap-8">
        <EarlierTransferNotice draft={draft} change={change} />
        {draft.uncertain ? (
          <SentRoute
            draft={draft}
            stores={props.stores}
            destinations={props.destinations}
          />
        ) : (
          <RouteFields
            draft={draft}
            change={change}
            stores={props.stores}
            destinations={props.destinations}
            problem={problem}
          />
        )}
        <section
          aria-labelledby="transfer-units"
          className="flex flex-col gap-3"
        >
          <h2 id="transfer-units" className="text-lg font-medium">
            Unidades
          </h2>
          {reads.notice && <ErrorAlert message={reads.notice} />}
          {!submission.pending && (
            <SendFailure error={submission.error} uncertain={draft.uncertain} />
          )}
          {blockedCount > 0 && !draft.uncertain && !submission.error && (
            <ProblemAlert message="Tire da lista as unidades marcadas para transferir as outras." />
          )}
          {count === 0 ? (
            <p className="rounded-2xl border border-dashed px-4 py-6 text-base text-muted-foreground">
              Leia a etiqueta de cada unidade que vai. Uma etiqueta lida duas
              vezes conta uma vez só.
            </p>
          ) : (
            draft.fromStoreId && (
              <ul
                aria-label="Unidades para transferir"
                className="flex flex-col overflow-hidden rounded-2xl border"
              >
                {draft.codes.map((code) => (
                  <BatchUnitRow
                    key={code}
                    code={code}
                    storeId={draft.fromStoreId ?? ""}
                    conflict={conflictFor(submission.error, code)}
                    onBlock={blocked.mark}
                    onRemove={draft.uncertain ? undefined : () => remove(code)}
                  />
                ))}
              </ul>
            )
          )}
          {!draft.uncertain && (
            <Button
              variant="outline"
              size="lg"
              onClick={() => setScanning(true)}
            >
              <HugeiconsIcon
                icon={QrCodeIcon}
                data-icon="inline-start"
                aria-hidden
              />
              Ler etiquetas
            </Button>
          )}
        </section>
      </div>
      <BarcodeScanner
        open={scanning}
        title="Ler etiquetas"
        formats={["qr_code"]}
        onClose={() => setScanning(false)}
        onDetected={({ value }) => reads.read(value)}
        feedback={
          <ScanTally last={reads.outcome}>
            {unitCount(count)} na lista
          </ScanTally>
        }
      />
    </Page>
  )
}

function conflictFor(error: unknown, code: string) {
  const conflict = unitConflict(error)
  return conflict?.code === code ? conflict : null
}

function SendFailure(props: { error: unknown; uncertain: boolean }) {
  if (props.uncertain) return <ProblemAlert message={UNCERTAIN_TRANSFER} />
  // An earlier transfer has its own notice.
  if (!props.error || earlierRecordId(props.error, "transfer") !== null)
    return null
  const message = inventoryErrorMessage(props.error)
  return (
    <ProblemAlert
      message={
        unitConflict(props.error)
          ? `${message} Tire-a da lista e tente de novo.`
          : message
      }
    />
  )
}

function RouteFields(props: {
  draft: TransferDraft
  change: ChangeTransferDraft
  stores: readonly Store[]
  destinations: readonly StoreRef[]
  problem: string | null
}) {
  const { draft, change } = props
  const others = props.destinations.filter((s) => s.id !== draft.fromStoreId)
  return (
    <div className="flex flex-col gap-4">
      {props.problem && <ProblemAlert message={props.problem} />}
      <StorePicker
        stores={props.stores}
        value={draft.fromStoreId}
        label="Sai de"
        onChange={(id) => change((d) => chooseOrigin(d, id))}
      />
      {draft.fromStoreId !== null && others.length === 0 ? (
        <p className="text-base text-muted-foreground">
          Não há outra loja para onde transferir. Cadastre a outra loja em Conta
          › Lojas.
        </p>
      ) : (
        <DestinationPicker
          stores={others}
          value={draft.toStoreId}
          onChange={(id) => change((d) => ({ ...d, toStoreId: id }))}
        />
      )}
    </div>
  )
}

/** Awaiting "Tentar de novo": the stores sent, not editable. */
function SentRoute(props: {
  draft: TransferDraft
  stores: readonly Store[]
  destinations: readonly StoreRef[]
}) {
  return (
    <p className="text-base">
      Sai de {storeName(props.stores, props.draft.fromStoreId)} · vai para{" "}
      {storeName(props.destinations, props.draft.toStoreId)}
    </p>
  )
}

function storeName(list: readonly StoreRef[], id: string | null): string {
  return list.find((s) => s.id === id)?.name ?? "—"
}

function transferFrame(content: ReactNode) {
  return (
    <Page title={TITLE} back={BACK}>
      {content}
    </Page>
  )
}

/**
 * "Nova transferência": from one of her stores to any other store of the
 * company. She reads each unit's label (camera or "Digitar código"; a
 * mistyped code never reaches the API), each row says what it is or why it
 * can't go, and "Transferir" sends them in transit. The draft and its
 * idempotency key survive a reload; a lost answer locks it to "Tentar de
 * novo" with the same key. One with nothing read leaves from the current
 * store (the route remounts the screen when it switches).
 *
 * @example <NewTransferScreen />
 */
export function NewTransferScreen() {
  const { store, stores } = useCurrentStore()
  const destinations = useTransferDestinations()
  if (store === null) return transferFrame(<NoStores />)
  if (destinations.isPending)
    return transferFrame(<ListSkeleton label="Carregando lojas" />)
  if (destinations.isError)
    return transferFrame(
      <ListFailure
        error={destinations.error}
        onRetry={() => void destinations.refetch()}
      />
    )
  return <TransferForm stores={stores} destinations={destinations.data} />
}
