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

import { ListFailure, ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { paths } from "@/config/paths"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"

import { activeStores, useStores } from "../api/get-stores"
import type { CatalogLookup } from "../catalog-lookup"
import { useStoreChoice } from "../hooks/use-store-choice"
import { EXPIRING_SOON_DAYS } from "../utils/expiry"
import { ALL_STORES } from "../utils/store-choice"
import { NoStores } from "./no-stores"
import { ReadLabelButton } from "./read-label-button"
import { StockList } from "./stock-list"
import { StorePicker } from "./store-picker"

const SEARCH_PAUSE_MS = 300

/** Search text and "Vence em breve" live in the URL (`?busca=`, `?vence=1`). */
function useStockSearch() {
  const [params, setParams] = useSearchParams()
  const search = params.get("busca") ?? ""
  const expiring = params.get("vence") === "1"
  const update = (next: { search?: string; expiring?: boolean }) => {
    const query = new URLSearchParams()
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

function NewEntryLink() {
  return (
    <Link
      to={paths.stock.newEntry.getHref()}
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
 * "Estoque": which store (remembered; "Todas as lojas" with two or more),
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
  const stores = useStores()
  const [choice, choose] = useStoreChoice(user.user_id, stores.data)
  const { search, expiring, update } = useStockSearch()
  const page = (content: ReactNode) => (
    <Page title="Estoque" primaryAction={canManage && <NewEntryLink />}>
      {content}
    </Page>
  )
  if (stores.isPending) return page(<ListSkeleton label="Carregando lojas" />)
  if (stores.isError)
    return page(
      <ListFailure error={stores.error} onRetry={() => void stores.refetch()} />
    )
  const active = activeStores(stores.data)
  if (active.length === 0 || choice === null) return page(<NoStores />)
  return page(
    <>
      <div className="flex flex-col gap-4">
        <StorePicker
          stores={stores.data}
          value={choice}
          onChange={choose}
          allowAll
        />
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
        <Button
          variant={expiring ? "secondary" : "outline"}
          className="self-start"
          aria-pressed={expiring}
          onClick={() => update({ expiring: !expiring })}
        >
          Vence em breve ({EXPIRING_SOON_DAYS} dias)
        </Button>
      </div>
      <StockList
        stores={active}
        filters={{
          storeId: choice === ALL_STORES ? null : choice,
          search,
          expiringWithinDays: expiring ? EXPIRING_SOON_DAYS : null,
        }}
        onClear={() => update({ search: "", expiring: false })}
      />
    </>
  )
}
