import { QrCodeIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import {
  labelReadNotice,
  readUnitLabel,
} from "@/components/labels/read-unit-label"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { BarcodeScanner } from "@/components/scanner/barcode-scanner"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { outcomeUnknown } from "@/lib/api-error-message"
import { useCurrentStore } from "@/lib/current-store"
import { useShowToast } from "@/lib/toasts"
import type { Store } from "@/types/api"
import { unitCount } from "@/utils/variant-words"

import { useBlockedCodes } from "../hooks/use-blocked-codes"
import { useWriteOff } from "../hooks/use-write-off"
import {
  inventoryErrorMessage,
  UNCERTAIN_WRITE_OFF,
  unitConflict,
} from "../utils/describe-inventory-error"
import { BatchUnitRow } from "./batch-unit-row"
import { NoStores } from "./no-stores"
import { StorePicker } from "./store-picker"
import { WriteOffFields } from "./write-off-fields"

const BACK = { to: paths.stock.home.getHref(), label: "Estoque" }

/** The scanned codes, in order, without repeats, and which are blocked. */
function useCodeList() {
  const [codes, setCodes] = useState<string[]>([])
  const blocked = useBlockedCodes()
  const [notice, setNotice] = useState<string | null>(null)
  const add = (raw: string) => {
    const label = readUnitLabel(raw)
    setNotice(labelReadNotice(label))
    if (label.kind !== "unit") return
    setCodes((list) =>
      list.includes(label.code) ? list : [...list, label.code]
    )
  }
  const remove = (code: string) => {
    setCodes((list) => list.filter((c) => c !== code))
    blocked.forget(code)
  }
  return {
    codes,
    setCodes,
    blockedCount: blocked.countIn(codes),
    notice,
    add,
    remove,
    markBlocked: blocked.mark,
  }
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
  const [followed, setFollowed] = useState(initial)
  const [scanning, setScanning] = useState(false)
  const list = useCodeList()
  // The current store switched: an empty list follows it; labels already
  // read keep their store (they are there). Adjusted during render, React's
  // way to follow a prop, so the old store never shows once more.
  if (initial !== followed) {
    setFollowed(initial)
    if (list.codes.length === 0) setStoreId(initial)
  }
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
  const { blockedCount } = list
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
 * "Dar baixa em várias": the store (the current one to start with), read
 * label after label (repeats count once; units that can't leave say why),
 * choose the reason, and one write-off takes them all out. A 409 marks the
 * unit it names. A switch of the current store moves an empty list along.
 *
 * @example <BatchWriteOffScreen />
 */
export function BatchWriteOffScreen() {
  const { store, stores } = useCurrentStore()
  if (store === null)
    return (
      <Page title="Dar baixa em várias" back={BACK}>
        <NoStores />
      </Page>
    )
  return <BatchForm stores={stores} initial={store.id} />
}
