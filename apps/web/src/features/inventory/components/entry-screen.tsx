import { BarcodeScanIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { CheckField } from "@/components/form/check-field"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useFocusFirstProblem } from "@/hooks/use-focus-first-problem"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useUser } from "@/lib/auth"
import { useCurrentStore } from "@/lib/current-store"
import type { Store } from "@/types/api"
import { companyToday } from "@/utils/expiry"
import { randomUuid } from "@/utils/random-uuid"

import type { CatalogLookup } from "../catalog-lookup"
import { useEntryDraft } from "../hooks/use-entry-draft"
import { useEntryScans } from "../hooks/use-entry-scans"
import { useServerCostPrefill } from "../hooks/use-server-cost-prefill"
import { useSubmitEntry } from "../hooks/use-submit-entry"
import {
  addVariant,
  draftUnitCount,
  type EntryDraft,
} from "../utils/entry-draft"
import { draftIsReady } from "../utils/entry-request"
import {
  opensScannerOnOpen,
  type EntryScanOnOpen,
} from "../utils/entry-scan-state"
import { repeatedUnits } from "../utils/entry-sending"
import { lastCost } from "../utils/last-costs"
import { DiscardEntryOverlay } from "./discard-entry-overlay"
import { EarlierEntryNotice } from "./earlier-entry-notice"
import { EntryItems } from "./entry-items"
import { EntryReview } from "./entry-review"
import { EntryScanner } from "./entry-scanner"
import { NoStores } from "./no-stores"
import { ProductSearchOverlay } from "./product-search-overlay"
import { StorePicker } from "./store-picker"

type EntryTask = "search" | "discard"
const BACK = { to: paths.stock.home.getHref(), label: "Estoque" }

/**
 * The draft's store while it's on screen: kept if still in use (a store
 * archived meanwhile isn't), else the current store; null = she picks. One
 * awaiting "Tentar de novo" keeps the store it was sent to.
 */
function useDefaultStore(
  stores: readonly Store[],
  draft: EntryDraft,
  change: (edit: (d: EntryDraft) => EntryDraft) => void,
  currentId: string | null
) {
  useEffect(() => {
    if (draft.uncertain) return
    if (stores.some((store) => store.id === draft.storeId)) return
    if (currentId !== draft.storeId)
      change((d) => ({ ...d, storeId: currentId }))
  }, [stores, draft.storeId, draft.uncertain, change, currentId])
}

/** Bottom-pinned while editing: "Escanear" next to "Revisar entrada". */
function EditActions(props: {
  draft: EntryDraft
  onScan: () => void
  onReview: () => void
}) {
  const units = draftUnitCount(props.draft)
  return (
    <div className="grid grid-cols-[auto_1fr] gap-2">
      <Button variant="outline" size="lg" onClick={props.onScan}>
        <HugeiconsIcon
          icon={BarcodeScanIcon}
          data-icon="inline-start"
          aria-hidden
        />
        Escanear
      </Button>
      <Button
        size="lg"
        disabled={props.draft.items.length === 0}
        onClick={props.onReview}
      >
        {units === 0 ? "Revisar entrada" : `Revisar entrada (${units} un.)`}
      </Button>
    </div>
  )
}

/**
 * "Dar entrada": receive an order into a store. Lines come from scanning
 * barcodes (the camera stays open; a code no product has is kept apart in
 * "Sem cadastro" and scanning goes on) or searching; each has its lot,
 * expiry, quantity and unit cost. Then a review, and "Registrar entrada"
 * (idempotent, see `useSubmitEntry`). The draft survives reloads and the
 * trip to register a product; one without lines starts on the current
 * store (the route remounts the screen when it switches). `scanOnOpen`
 * opens the scanner with the page (`opensScannerOnOpen`); closing it
 * leaves her here.
 *
 * @example <EntryScreen catalog={catalogLookup} scanOnOpen="start" />
 */
export function EntryScreen({
  catalog,
  scanOnOpen = null,
}: {
  catalog: CatalogLookup
  scanOnOpen?: EntryScanOnOpen | null
}) {
  const user = useUser()
  const { store: current, stores } = useCurrentStore()
  const currentId = current?.id ?? null
  const { draft, change, settle, discard, storage } = useEntryDraft(
    user.user_id,
    currentId
  )
  const [reviewing, setReviewing] = useState(draft.uncertain)
  const [attempt, setAttempt] = useState(0)
  // Times "Registrar entrada" couldn't go on.
  const [stopped, setStopped] = useState(0)
  const [scanning, setScanning] = useState(() =>
    opensScannerOnOpen(scanOnOpen, draft)
  )
  const { task, key, start, overlay } = useOverlayTask<EntryTask>()
  // After a "Revisar" with problems, or a send that failed, the first one
  // gets the focus.
  const form = useFocusFirstProblem(attempt + stopped)
  const today = companyToday()
  useDefaultStore(stores, draft, change, currentId)
  const showReview = draft.uncertain || (reviewing && draft.items.length > 0)
  const prefillCost = useServerCostPrefill(change, !showReview)
  // Born with this phone's last cost for the variant; the company's last
  // recorded one (any phone, any store) replaces it when the API answers.
  const newLine = (variantId: string) => {
    const line = {
      id: randomUuid(),
      cost: lastCost(storage, user.user_id, variantId),
    }
    prefillCost(line, variantId)
    return line
  }
  const scans = useEntryScans({ catalog, draft, change, newLine })
  const submission = useSubmitEntry({
    draft,
    change,
    settle,
    storage,
    userId: user.user_id,
    currentStoreId: currentId,
  })
  const stop = () => setStopped((n) => n + 1)
  // What an earlier entry already has is hers to say, before anything goes.
  const register = () =>
    repeatedUnits(draft).length > 0 ? stop() : submission.submit(stop)
  if (current === null)
    return (
      <Page title="Dar entrada" back={BACK}>
        <NoStores />
      </Page>
    )
  const store = stores.find((s) => s.id === draft.storeId)
  const review = () => {
    setAttempt((n) => n + 1)
    if (!draftIsReady(draft)) return
    submission.reset()
    setReviewing(true)
  }
  const checked = attempt > 0
  return (
    <Page
      title={showReview ? "Revisar entrada" : "Dar entrada"}
      back={BACK}
      primaryAction={
        showReview ? (
          <PendingButton
            pending={submission.pending}
            label={draft.uncertain ? "Tentar de novo" : "Registrar entrada"}
            pendingLabel="Registrando entrada"
            onClick={register}
          />
        ) : (
          <EditActions
            draft={draft}
            onScan={() => setScanning(true)}
            onReview={review}
          />
        )
      }
    >
      <div ref={form} className="flex flex-col gap-8">
        <EarlierEntryNotice
          draft={draft}
          change={change}
          isProblem={showReview}
        />
        {showReview ? (
          <EntryReview
            draft={draft}
            storeName={store?.name ?? "não está mais na sua lista"}
            today={today}
            pending={submission.pending}
            error={submission.error}
            onEdit={() => setReviewing(false)}
          />
        ) : (
          <>
            {checked && !draftIsReady(draft) && (
              <ErrorAlert
                message={
                  draft.storeId === null
                    ? "Escolha a loja que recebeu a entrada."
                    : "Confira os campos marcados em vermelho."
                }
              />
            )}
            <div className="flex flex-col gap-4">
              <StorePicker
                stores={stores}
                value={draft.storeId}
                label="Loja que recebeu"
                onChange={(storeId) => change((d) => ({ ...d, storeId }))}
              />
              <CheckField
                label="Estoque que eu já tinha"
                description="Não conta como compra do mês."
                checked={draft.kind === "opening"}
                onCheckedChange={(owned) =>
                  change((d) => ({
                    ...d,
                    kind: owned ? "opening" : "purchase",
                  }))
                }
              />
            </div>
            <EntryItems
              draft={draft}
              change={change}
              checked={checked}
              today={today}
              catalog={catalog}
              retrying={scans.retrying}
              onRetry={scans.retry}
              onSearch={() => start("search")}
              onDiscard={() => start("discard")}
            />
          </>
        )}
      </div>
      <EntryScanner
        open={scanning}
        draft={draft}
        catalog={catalog}
        last={scans.last}
        onRead={scans.read}
        onClose={() => setScanning(false)}
      />
      {task === "search" && (
        <ProductSearchOverlay
          key={key}
          {...overlay}
          catalog={catalog}
          onPick={(variant) => {
            const line = newLine(variant.id)
            change((d) => addVariant(d, variant, line))
            overlay.onOpenChange(false)
          }}
        />
      )}
      {task === "discard" && (
        <DiscardEntryOverlay
          key={key}
          {...overlay}
          units={draftUnitCount(draft)}
          onDiscard={() => {
            discard()
            setAttempt(0)
          }}
        />
      )}
    </Page>
  )
}
