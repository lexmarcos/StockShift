import { useEffect, useRef, useState } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { Button } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useUser } from "@/lib/auth"
import { useCurrentStore } from "@/lib/current-store"
import type { Store, VariantRef } from "@/types/api"

import type { CatalogLookup } from "../catalog-lookup"
import { useEntryDraft } from "../hooks/use-entry-draft"
import { useSubmitEntry } from "../hooks/use-submit-entry"
import {
  addVariant,
  draftUnitCount,
  type EntryDraft,
} from "../utils/entry-draft"
import { draftIsReady } from "../utils/entry-request"
import { companyToday } from "../utils/expiry"
import { lastCost } from "../utils/last-costs"
import { randomUuid } from "../utils/random-uuid"
import { DiscardEntryOverlay } from "./discard-entry-overlay"
import { EntryItems, type ScanMiss } from "./entry-items"
import { EntryReview } from "./entry-review"
import { EntryScanner } from "./entry-scanner"
import { NoStores } from "./no-stores"
import { ProductSearchOverlay } from "./product-search-overlay"
import { StorePicker } from "./store-picker"

type EntryTask = "search" | "discard"
const BACK = { to: paths.stock.home.getHref(), label: "Estoque" }

/**
 * The draft's store while it's on screen: kept if still in use (a store
 * archived meanwhile isn't), else the current store; null = she picks.
 */
function useDefaultStore(
  stores: readonly Store[],
  draft: EntryDraft,
  change: (edit: (d: EntryDraft) => EntryDraft) => void,
  currentId: string | null
) {
  useEffect(() => {
    if (stores.some((store) => store.id === draft.storeId)) return
    if (currentId !== draft.storeId)
      change((d) => ({ ...d, storeId: currentId }))
  }, [stores, draft.storeId, change, currentId])
}

/** After a "Revisar" with problems, the first field to fix gets the focus. */
function useFocusFirstProblem(attempt: number) {
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (attempt === 0) return
    container.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"]')
      ?.focus()
  }, [attempt])
  return container
}

/**
 * "Dar entrada": receive an order into a store. Lines come from scanning
 * barcodes or searching; each has its lot, expiry, quantity and unit cost.
 * Then a review, and "Registrar entrada" (idempotent, see `useSubmitEntry`).
 * The draft survives reloads and the trip to register a product; one
 * without lines starts on the current store (the route remounts the screen
 * when it switches).
 *
 * @example <EntryScreen catalog={catalogLookup} />
 */
export function EntryScreen({ catalog }: { catalog: CatalogLookup }) {
  const user = useUser()
  const { store: current, stores } = useCurrentStore()
  const currentId = current?.id ?? null
  const { draft, change, finish, storage } = useEntryDraft(
    user.user_id,
    currentId
  )
  const [reviewing, setReviewing] = useState(draft.uncertain)
  const [attempt, setAttempt] = useState(0)
  const [scanning, setScanning] = useState(false)
  const [miss, setMiss] = useState<ScanMiss | null>(null)
  const { task, key, start, overlay } = useOverlayTask<EntryTask>()
  const form = useFocusFirstProblem(attempt)
  const today = companyToday()
  useDefaultStore(stores, draft, change, currentId)
  const submission = useSubmitEntry({
    draft,
    change,
    finish,
    storage,
    userId: user.user_id,
  })
  const add = (variant: VariantRef) => {
    setMiss(null)
    change((d) =>
      addVariant(d, variant, {
        id: randomUuid(),
        cost: lastCost(storage, user.user_id, variant.id),
      })
    )
  }
  const showReview = reviewing || draft.uncertain
  if (current === null)
    return (
      <Page title="Dar entrada" back={BACK}>
        <NoStores />
      </Page>
    )
  const store = stores.find((s) => s.id === draft.storeId)
  const review = () => {
    setAttempt((n) => n + 1)
    if (draftIsReady(draft)) setReviewing(true)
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
            onClick={submission.submit}
          />
        ) : (
          <Button
            size="lg"
            disabled={draft.items.length === 0}
            onClick={review}
          >
            {draft.items.length === 0
              ? "Revisar entrada"
              : `Revisar entrada (${draftUnitCount(draft)} un.)`}
          </Button>
        )
      }
    >
      {showReview && store ? (
        <EntryReview
          draft={draft}
          storeName={store.name}
          today={today}
          error={submission.error}
          onEdit={() => setReviewing(false)}
        />
      ) : (
        <div ref={form} className="flex flex-col gap-8">
          {checked && !draftIsReady(draft) && (
            <ErrorAlert
              message={
                draft.storeId === null
                  ? "Escolha a loja que recebeu a entrada."
                  : "Confira os campos marcados em vermelho."
              }
            />
          )}
          <StorePicker
            stores={stores}
            value={draft.storeId}
            label="Loja que recebeu"
            onChange={(storeId) => change((d) => ({ ...d, storeId }))}
          />
          <EntryItems
            draft={draft}
            change={change}
            checked={checked}
            today={today}
            miss={miss}
            catalog={catalog}
            onScan={() => {
              setMiss(null)
              setScanning(true)
            }}
            onSearch={() => start("search")}
            onDiscard={() => start("discard")}
          />
        </div>
      )}
      <EntryScanner
        open={scanning}
        catalog={catalog}
        onClose={() => setScanning(false)}
        onVariant={add}
        onMiss={(found) => {
          setScanning(false)
          setMiss(found)
        }}
      />
      {task === "search" && (
        <ProductSearchOverlay
          key={key}
          {...overlay}
          catalog={catalog}
          onPick={(variant) => {
            add(variant)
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
            finish()
            setAttempt(0)
          }}
        />
      )}
    </Page>
  )
}
