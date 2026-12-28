import { QrCodeIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import { ScanTally } from "@/components/scanner/scan-tally"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useFocusFirstProblem } from "@/hooks/use-focus-first-problem"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useWayBack } from "@/hooks/use-way-back"
import { useCurrentStore } from "@/lib/current-store"
import { activeStores } from "@/lib/reachable-stores"
import { useShowToast } from "@/lib/toasts"
import type { Store } from "@/types/api"
import { unitCount } from "@/utils/variant-words"

import { useBlockedCodes } from "../hooks/use-blocked-codes"
import { useListReads } from "../hooks/use-list-reads"
import { useUnitsNotExpired } from "../hooks/use-units-not-expired"
import { useWriteOff } from "../hooks/use-write-off"
import {
  inventoryErrorMessage,
  UNCERTAIN_WRITE_OFF,
  unitConflict,
} from "../utils/describe-inventory-error"
import { BatchUnitRow } from "./batch-unit-row"
import { NoStores } from "./no-stores"
import { NotExpiredOverlay } from "./not-expired-overlay"
import { StorePicker } from "./store-picker"
import { WriteOffFields } from "./write-off-fields"

const BACK = { to: paths.stock.home.getHref(), label: "Estoque" }

/** The scanned codes, in order, without repeats, and which are blocked. */
function useCodeList() {
  const [codes, setCodes] = useState<string[]>([])
  const blocked = useBlockedCodes()
  const add = (code: string) =>
    setCodes((list) => (list.includes(code) ? list : [...list, code]))
  const remove = (code: string) => {
    setCodes((list) => list.filter((c) => c !== code))
    blocked.forget(code)
  }
  return {
    codes,
    setCodes,
    blockedCount: blocked.countIn(codes),
    add,
    remove,
    markBlocked: blocked.mark,
  }
}

type CodeList = ReturnType<typeof useCodeList>

/** What stops the write-off, above the list; `data-problem` brings it into view. */
function BatchProblems(props: {
  list: CodeList
  error: unknown
  uncertain: boolean
  tried: boolean
}) {
  const { list, error } = props
  const message = () => {
    if (props.uncertain) return UNCERTAIN_WRITE_OFF
    if (unitConflict(error))
      return `${inventoryErrorMessage(error)} Tire-a da lista e tente de novo.`
    if (error !== null) return inventoryErrorMessage(error)
    if (list.blockedCount > 0)
      return "Tire da lista as unidades marcadas para dar baixa nas outras."
    if (props.tried && list.codes.length === 0)
      return "Leia a etiqueta de pelo menos uma unidade."
    return null
  }
  const problem = message()
  if (problem === null) return null
  return (
    <div data-problem tabIndex={-1} className="outline-none">
      <ErrorAlert message={problem} />
    </div>
  )
}

/**
 * The store the units leave from: `opening` first, then the current store
 * when it is switched under an empty list; labels already read keep their
 * store (they are there). Adjusted during render, React's way to follow a
 * prop, so the old store never shows once more.
 */
function useBatchStore(current: string, opening: string, empty: boolean) {
  const [storeId, setStoreId] = useState(opening)
  const [followed, setFollowed] = useState(current)
  if (current !== followed) {
    setFollowed(current)
    if (empty) setStoreId(current)
  }
  return { storeId, setStoreId }
}

/**
 * The write-off of a list of labels: `send` checks what is missing (each
 * try counts in `attempt`), asks when a unit leaving as "Vencido" hasn't
 * expired (`asking`), and records it.
 */
function useBatchWriteOff(options: {
  list: CodeList
  storeId: string
  expired: boolean
  onAllDone: () => void
}) {
  const { list, storeId } = options
  const notify = useShowToast()
  const asking = useOverlayTask<"not-expired">()
  const [attempt, setAttempt] = useState(0)
  const writeOff = useWriteOff({
    initialReason: options.expired ? "expired" : null,
    onDone: (result, onScreen) => {
      notify({
        tone: "success",
        title: `Baixa registrada: ${unitCount(result.units.length)}`,
      })
      if (!onScreen) return
      setAttempt(0)
      // Only what the API wrote off leaves the list: a retry after a lost
      // answer replays the first request, not labels read since.
      const done = new Set(result.units.map((unit) => unit.code))
      list.setCodes((codes) => codes.filter((code) => !done.has(code)))
      if (list.codes.every((code) => done.has(code))) options.onAllDone()
    },
  })
  const { error, isPending } = writeOff.mutation
  const notExpired = useUnitsNotExpired(list.codes, writeOff.choice.reason)
  // No answer: the units may already be out (and now show "já baixada").
  // Sending the same again gets the write-off made, never a second.
  const { uncertain } = writeOff
  const record = () => writeOff.confirm(storeId, list.codes)
  const send = () => {
    setAttempt((count) => count + 1)
    if (list.codes.length === 0) return
    if (uncertain) return record()
    if (list.blockedCount > 0) return
    if (notExpired.count > 0) return asking.start("not-expired")
    record()
  }
  return {
    ...writeOff,
    error,
    attempt,
    send,
    record,
    asking,
    notExpiredCount: notExpired.count,
    pendingLabel: isPending ? "Dando baixa" : "Conferindo as validades",
    pending: isPending || notExpired.checking,
  }
}

function BatchForm(props: {
  stores: readonly Store[]
  current: string
  expiredIn: string | null
}) {
  const { current, expiredIn } = props
  const { goBack } = useWayBack(BACK)
  const [scanning, setScanning] = useState(expiredIn !== null)
  const list = useCodeList()
  const { storeId, setStoreId } = useBatchStore(
    current,
    expiredIn ?? current,
    list.codes.length === 0
  )
  const reads = useListReads({ storeId, codes: list.codes, add: list.add })
  const writeOff = useBatchWriteOff({
    list,
    storeId,
    expired: expiredIn !== null,
    // Back to "Vencendo", which no longer lists them.
    onAllDone: () => {
      if (expiredIn !== null) goBack()
    },
  })
  const { error, asking } = writeOff
  const conflict = unitConflict(error)
  const remove = (code: string) => {
    if (conflict?.code === code) writeOff.mutation.reset()
    list.remove(code)
  }
  // A refusal comes after the try: it is one more thing to bring into view.
  const form = useFocusFirstProblem(
    writeOff.attempt * 2 + (error === null ? 0 : 1)
  )
  return (
    <Page
      title="Dar baixa em várias"
      back={BACK}
      primaryAction={
        <PendingButton
          variant="destructive"
          pending={writeOff.pending}
          label={
            list.codes.length > 0
              ? `Dar baixa em ${unitCount(list.codes.length)}`
              : "Dar baixa"
          }
          pendingLabel={writeOff.pendingLabel}
          onClick={writeOff.send}
        />
      }
    >
      <div ref={form} className="flex flex-col gap-8">
        <StorePicker
          stores={props.stores}
          value={storeId}
          label="Loja de onde saem"
          onChange={setStoreId}
          disabled={writeOff.uncertain}
        />
        <section aria-labelledby="batch-units" className="flex flex-col gap-3">
          <h2 id="batch-units" className="text-lg font-medium">
            Unidades
          </h2>
          {reads.notice && <ErrorAlert message={reads.notice} />}
          <BatchProblems
            list={list}
            error={error}
            uncertain={writeOff.uncertain && !writeOff.pending}
            tried={writeOff.attempt > 0}
          />
          {list.codes.length === 0 ? (
            <p className="rounded-2xl border border-dashed px-4 py-6 text-base text-muted-foreground">
              Leia a etiqueta de cada unidade. Uma etiqueta lida duas vezes
              conta uma vez só.
            </p>
          ) : (
            storeId && (
              <ul
                aria-label="Unidades para dar baixa"
                className="flex flex-col overflow-hidden rounded-2xl border"
              >
                {list.codes.map((code) => (
                  <BatchUnitRow
                    key={code}
                    code={code}
                    storeId={storeId}
                    conflict={conflict?.code === code ? conflict : null}
                    leavesAsExpired={writeOff.choice.reason === "expired"}
                    onBlock={list.markBlocked}
                    onRemove={
                      writeOff.uncertain ? undefined : () => remove(code)
                    }
                  />
                ))}
              </ul>
            )
          )}
          <Button variant="outline" size="lg" onClick={() => setScanning(true)}>
            <HugeiconsIcon
              icon={QrCodeIcon}
              data-icon="inline-start"
              aria-hidden
            />
            Ler etiquetas
          </Button>
        </section>
        <WriteOffFields
          value={writeOff.choice}
          onChange={writeOff.setChoice}
          errors={writeOff.problems}
          disabled={writeOff.uncertain}
        />
      </div>
      {asking.task && (
        <NotExpiredOverlay
          key={asking.key}
          {...asking.overlay}
          count={writeOff.notExpiredCount}
          onConfirm={writeOff.record}
        />
      )}
      <BarcodeScanner
        open={scanning}
        title="Ler etiquetas"
        formats={["qr_code"]}
        onClose={() => setScanning(false)}
        onDetected={({ value }) => reads.read(value)}
        feedback={
          <ScanTally last={reads.outcome}>
            {unitCount(list.codes.length)} na lista
          </ScanTally>
        }
      />
    </Page>
  )
}

/**
 * "Dar baixa em várias": the store (the current one to start with), read
 * label after label (repeats count once; units that can't leave say why),
 * choose the reason, and one write-off takes them all out. A 409 marks the
 * unit it names. A switch of the current store moves an empty list along.
 *
 * `expiredIn`: she comes from "Vencendo" for that store's expired units. It
 * opens there, with "Vencido" chosen and the scanner open, and goes back
 * once they are out.
 *
 * @example <BatchWriteOffScreen expiredIn={null} />
 */
export function BatchWriteOffScreen({
  expiredIn,
}: {
  expiredIn: string | null
}) {
  const { store, stores } = useCurrentStore()
  if (store === null)
    return (
      <Page title="Dar baixa em várias" back={BACK}>
        <NoStores />
      </Page>
    )
  const reached = activeStores(stores).some(({ id }) => id === expiredIn)
  return (
    <BatchForm
      stores={stores}
      current={store.id}
      expiredIn={reached ? expiredIn : null}
    />
  )
}
