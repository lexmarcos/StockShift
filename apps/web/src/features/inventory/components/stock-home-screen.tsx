import {
  ArrowDataTransferHorizontalIcon,
  CheckListIcon,
  DeliveryBox01Icon,
  PackageReceiveIcon,
  PackageRemoveIcon,
  Search01Icon,
  Cancel01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { Link, useSearchParams } from "react-router"

import { StoreScope } from "@/components/current-store/store-scope"
import { useStoreScope } from "@/components/current-store/use-store-scope"
import { Page } from "@/components/layouts/page"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { paths } from "@/config/paths"
import { useComingFrom } from "@/hooks/use-way-back"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import { useCurrentStore } from "@/lib/current-store"
import { EXPIRING_SOON_DAYS } from "@/utils/expiry"

import type { CatalogLookup } from "../catalog-lookup"
import { START_SCANNING_STATE } from "../utils/entry-scan-state"
import { NoStores } from "./no-stores"
import { ReadLabelButton } from "./read-label-button"
import { StockList } from "./stock-list"

const SEARCH_PAUSE_MS = 300

/** Search text and "Vence em breve" live in the URL (`?busca=`, `?vence=1`). */
function useStockSearch() {
  const [params, setParams] = useSearchParams()
  const search = params.get("busca") ?? ""
  const expiring = params.get("vence") === "1"
  const update = (next: { search?: string; expiring?: boolean }) => {
    // Kept: anything else in the URL ("Todas as lojas", `useStoreScope`).
    const query = new URLSearchParams(params)
    query.delete("busca")
    query.delete("vence")
    const text = (next.search ?? search).trim()
    if (text) query.set("busca", text)
    if (next.expiring ?? expiring) query.set("vence", "1")
    setParams(query, { replace: true })
  }
  return { search, expiring, update }
}

function SearchBox(props: { value: string; onSearch: (text: string) => void }) {
  const [text, setText] = useState(props.value)
  const pushed = useRef(props.value)
  const { onSearch } = props
  // Cleared from outside ("Limpar busca e filtro"): show it.
  useEffect(() => {
    if (props.value === pushed.current) return
    pushed.current = props.value
    setText(props.value)
  }, [props.value])
  useEffect(() => {
    if (text.trim() === pushed.current.trim()) return undefined
    const timer = window.setTimeout(() => {
      pushed.current = text.trim()
      onSearch(text.trim())
    }, SEARCH_PAUSE_MS)
    return () => window.clearTimeout(timer)
  }, [text, onSearch])
  return (
    <InputGroup>
      <InputGroupAddon>
        <HugeiconsIcon icon={Search01Icon} aria-hidden />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        aria-label="Buscar no estoque"
        placeholder="Produto, variação ou marca"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {text !== "" && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-sm"
            aria-label="Limpar busca"
            onClick={() => {
              setText("")
              pushed.current = ""
              onSearch("")
            }}
          >
            <HugeiconsIcon icon={Cancel01Icon} aria-hidden />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}

/** Opens the entry with its scanner when the entry is empty. */
function NewEntryLink() {
  return (
    <Link
      to={paths.stock.newEntry.getHref()}
      state={START_SCANNING_STATE}
      className={buttonVariants({ size: "lg" })}
    >
      <HugeiconsIcon
        icon={PackageReceiveIcon}
        data-icon="inline-start"
        aria-hidden
      />
      Dar entrada
    </Link>
  )
}

/**
 * The report that goes with what the list shows: what to buy again, or,
 * while it is filtered by expiry, the lots by how soon they expire.
 */
function ReportLink(props: { expiring: boolean; all: boolean }) {
  const { expiring, runningLow } = paths.reports
  const report = props.expiring ? expiring : runningLow
  const state = useComingFrom("Estoque")
  return (
    <Link
      to={report.getHref({ allStores: props.all })}
      state={state}
      className={buttonVariants({ variant: "link" })}
    >
      {props.expiring ? "Ver por prazo" : "O que está acabando"}
    </Link>
  )
}

/**
 * "Estoque": the current store's stock ("Todas as lojas" with two or more),
 * search and "Vence em breve", the variants in stock, and the day's
 * actions — "Dar entrada" (the primary one, at the bottom on phones),
 * "Ler etiqueta", "Dar baixa em várias", "Entradas" (to reprint labels),
 * "Transferências" and "Contagens".
 *
 * @example <StockHomeScreen catalog={catalogLookup} />
 */
export function StockHomeScreen({ catalog }: { catalog: CatalogLookup }) {
  const user = useUser()
  const canManage = hasPermission(user, PERMISSIONS.stockManage)
  const readsReports = hasPermission(user, PERMISSIONS.reportsView)
  const { store, stores } = useCurrentStore()
  const scope = useStoreScope()
  const { search, expiring, update } = useStockSearch()
  const page = (content: ReactNode) => (
    <Page title="Estoque" primaryAction={canManage && <NewEntryLink />}>
      {content}
    </Page>
  )
  if (store === null) return page(<NoStores />)
  return page(
    <>
      <div className="flex flex-col gap-4">
        <StoreScope all={scope.all} onShowAll={scope.showAll} />
        <div className="flex flex-wrap gap-2">
          <ReadLabelButton catalog={catalog} />
          {canManage && (
            <Link
              to={paths.stock.writeOff.getHref()}
              className={buttonVariants({ variant: "outline", size: "lg" })}
            >
              <HugeiconsIcon
                icon={PackageRemoveIcon}
                data-icon="inline-start"
                aria-hidden
              />
              Dar baixa em várias
            </Link>
          )}
          <Link
            to={paths.stock.entries.getHref()}
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            <HugeiconsIcon
              icon={DeliveryBox01Icon}
              data-icon="inline-start"
              aria-hidden
            />
            Entradas
          </Link>
          <Link
            to={paths.stock.transfers.getHref()}
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            <HugeiconsIcon
              icon={ArrowDataTransferHorizontalIcon}
              data-icon="inline-start"
              aria-hidden
            />
            Transferências
          </Link>
          <Link
            to={paths.stock.counts.getHref()}
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            <HugeiconsIcon
              icon={CheckListIcon}
              data-icon="inline-start"
              aria-hidden
            />
            Contagens
          </Link>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <SearchBox
          value={search}
          onSearch={(text) => update({ search: text })}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={expiring ? "secondary" : "outline"}
            aria-pressed={expiring}
            onClick={() => update({ expiring: !expiring })}
          >
            Vence em breve ({EXPIRING_SOON_DAYS} dias)
          </Button>
          {readsReports && <ReportLink expiring={expiring} all={scope.all} />}
        </div>
      </div>
      <StockList
        stores={stores}
        filters={{
          storeId: scope.storeId,
          search,
          expiringWithinDays: expiring ? EXPIRING_SOON_DAYS : null,
        }}
        onClear={() => update({ search: "", expiring: false })}
      />
    </>
  )
}
