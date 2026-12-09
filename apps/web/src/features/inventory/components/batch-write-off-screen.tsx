import { QrCodeIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useCallback, useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useUser } from "@/lib/auth"
import { useShowToast } from "@/lib/toasts"
import type { Store } from "@/types/api"

import { activeStores, useStores } from "../api/get-stores"
import { useStoreChoice } from "../hooks/use-store-choice"
import { useWriteOff } from "../hooks/use-write-off"
import {
  inventoryErrorMessage,
  outcomeUnknown,
  UNCERTAIN_WRITE_OFF,
  unitConflict,
} from "../utils/describe-inventory-error"
import { readUnitLabel } from "../utils/read-unit-label"
import { ALL_STORES } from "../utils/store-choice"
import { unitCount } from "../utils/variant-words"
import { BatchUnitRow } from "./batch-unit-row"
import { NoStores } from "./no-stores"
import { StorePicker } from "./store-picker"
import { WriteOffFields } from "./write-off-fields"

const BACK = { to: paths.stock.home.getHref(), label: "Estoque" }

/** The scanned codes, in order, without repeats, and which are blocked. */
function useCodeList() {
  const [codes, setCodes] = useState<string[]>([])
  const [blocked, setBlocked] = useState<ReadonlySet<string>>(new Set())
  const [notice, setNotice] = useState<string | null>(null)
  const add = (raw: string) => {
    const label = readUnitLabel(raw)
    if (label.kind === "foreign")
      return setNotice("Esta etiqueta não é do StockShift.")
    if (label.kind === "mistyped")
      return setNotice(
        `Código de etiqueta inválido: ${label.code}. Leia de novo.`
      )
    setNotice(null)
    setCodes((list) =>
      list.includes(label.code) ? list : [...list, label.code]
    )
  }
  const remove = (code: string) => {
    setCodes((list) => list.filter((c) => c !== code))
    setBlocked((set) => new Set([...set].filter((c) => c !== code)))
  }
  const markBlocked = useCallback((code: string, isBlocked: boolean) => {
    setBlocked((set) => {
      if (set.has(code) === isBlocked) return set
      const next = new Set(set)
      if (isBlocked) next.add(code)
      else next.delete(code)
      return next
    })
  }, [])
  return { codes, setCodes, blocked, notice, add, remove, markBlocked }
}

function BatchForm({
  stores,
  initial,
}: {
  stores: readonly Store[]
  initial: string | null
}) {
  const notify = useShowToast()
  const [storeId, setStoreId] = useState<string | null>(initial)
  const [scanning, setScanning] = useState(false)
  const list = useCodeList()
  const writeOff = useWriteOff({
    onDone: (result) => {
      notify({
        tone: "success",
        title: `Baixa registrada: ${unitCount(result.units.length)}`,
      })
      // Only what the API wrote off leaves the list: a retry after a lost
      // answer replays the first request, not labels read since.
      const done = new Set(result.units.map((unit) => unit.code))
      list.setCodes((codes) => codes.filter((code) => !done.has(code)))
    },
  })
  const conflict = unitConflict(writeOff.mutation.error)
  const blockedCount = list.codes.filter((c) => list.blocked.has(c)).length
  // No answer: the units may already be out (and now show "já baixada").
  // Sending again with the same key gets the write-off made, never a second.
  const uncertain =
    writeOff.mutation.isError && outcomeUnknown(writeOff.mutation.error)
  const confirm = () => {
    if (storeId === null || list.codes.length === 0) return
    if (blockedCount > 0 && !uncertain) return
    writeOff.confirm(storeId, list.codes)
  }
  return (
    <Page
      title="Dar baixa em várias"
      back={BACK}
      primaryAction={
        <PendingButton
          variant="destructive"
          pending={writeOff.mutation.isPending}
          label={
            list.codes.length > 0
              ? `Dar baixa em ${unitCount(list.codes.length)}`
              : "Dar baixa"
          }
          pendingLabel="Dando baixa"
          onClick={confirm}
        />
      }
    >
      <StorePicker
        stores={stores}
        value={storeId}
        label="Loja de onde saem"
        onChange={(id) => setStoreId(id)}
      />
      <section aria-labelledby="batch-units" className="flex flex-col gap-3">
        <h2 id="batch-units" className="text-lg font-medium">
          Unidades
        </h2>
        {list.notice && <ErrorAlert message={list.notice} />}
        {writeOff.mutation.isError && (
          <ErrorAlert
            message={
              uncertain
                ? UNCERTAIN_WRITE_OFF
                : conflict
                  ? `${inventoryErrorMessage(writeOff.mutation.error)} Tire-a da lista e tente de novo.`
                  : inventoryErrorMessage(writeOff.mutation.error)
            }
          />
        )}
        {blockedCount > 0 && !writeOff.mutation.isError && (
          <ErrorAlert message="Tire da lista as unidades marcadas para dar baixa nas outras." />
        )}
        {list.codes.length === 0 ? (
          <p className="rounded-2xl border border-dashed px-4 py-6 text-base text-muted-foreground">
            Leia a etiqueta de cada unidade. Uma etiqueta lida duas vezes conta
            uma vez só.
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
                  conflict={conflict?.code === code ? conflict.reason : null}
                  onBlock={list.markBlocked}
                  onRemove={() => {
                    if (conflict?.code === code) writeOff.mutation.reset()
                    list.remove(code)
                  }}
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
      />
      {storeId === null && list.codes.length > 0 && (
        <ErrorAlert message="Escolha a loja de onde as unidades saem." />
      )}
      <BarcodeScanner
        open={scanning}
        title="Ler etiquetas"
        formats={["qr_code"]}
        onClose={() => setScanning(false)}
        onDetected={({ value }) => list.add(value)}
      />
    </Page>
  )
}

/**
 * "Dar baixa em várias": pick the store, read label after label (repeats
 * count once; units that can't leave say why), choose the reason, and one
 * write-off takes them all out. A 409 marks the unit it names.
 *
 * @example <BatchWriteOffScreen />
 */
export function BatchWriteOffScreen() {
  const user = useUser()
  const stores = useStores()
  const [choice] = useStoreChoice(user.user_id, stores.data)
  if (stores.isPending)
    return (
      <Page title="Dar baixa em várias" back={BACK}>
        <ListSkeleton label="Carregando lojas" />
      </Page>
    )
  if (stores.isError)
    return (
      <Page title="Dar baixa em várias" back={BACK}>
        <ListFailure
          error={stores.error}
          onRetry={() => void stores.refetch()}
        />
      </Page>
    )
  if (activeStores(stores.data).length === 0)
    return (
      <Page title="Dar baixa em várias" back={BACK}>
        <NoStores />
      </Page>
    )
  return (
    <BatchForm
      stores={stores.data}
      initial={choice === ALL_STORES ? null : choice}
    />
  )
}
