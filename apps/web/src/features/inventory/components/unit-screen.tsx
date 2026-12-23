import { Alert02Icon, PackageRemoveIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "react-router"

import { QueryPage } from "@/components/feedback/query-page"
import {
  PrintLabelsButton,
  PrintLabelsTask,
} from "@/components/labels/print-labels"
import { readUnitLabel } from "@/components/labels/read-unit-label"
import { Page } from "@/components/layouts/page"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type { Movement, ReferenceKind, StoreRef, UnitDetail } from "@/types/api"
import { formatMoment } from "@/utils/dates"
import { companyToday, expiryText, formatDay } from "@/utils/expiry"
import { formatBrl } from "@/utils/money"
import { variantTitle } from "@/utils/variant-words"

import { useUnit } from "../api/get-unit"
import { useRollLabelSetting } from "../hooks/use-roll-label-setting"
import { inventoryErrorMessage } from "../utils/describe-inventory-error"
import { unitLabel } from "../utils/labels"
import {
  unitStatusWords,
  writeOffReasonWords,
} from "../utils/write-off-reasons"
import { WriteOffOverlay } from "./write-off-overlay"

const BACK = { to: paths.stock.home.getHref(), label: "Estoque" }

/**
 * Where a unit in transit is headed and in which transfer: the API's unit
 * has no such field, its last "Saiu em transferência" says both.
 *
 * @example unitTransit(unit) // { to: { id: "s2", name: "Janduís" }, transferId: "t-1" }
 */
export function unitTransit(
  unit: Pick<UnitDetail, "status" | "history">
): { to: StoreRef | null; transferId: string } | null {
  if (unit.status !== "in_transit") return null
  const sent = unit.history.findLast((m) => m.kind === "transferred_out")
  if (sent?.reference?.kind !== "transfer") return null
  return { to: sent.to_store ?? null, transferId: sent.reference.id }
}

/** "Em estoque em Natal", "Em transferência para Janduís", "Baixada", "Vendida". */
function statusLine(unit: UnitDetail): string {
  const words = unitStatusWords(unit.status)
  if (unit.status === "in_stock" && unit.store)
    return `${words} em ${unit.store.name}`
  const to = unitTransit(unit)?.to
  if (to) return `${words} para ${to.name}`
  return words
}

/** The unit as a shelf label: code, status, the price large, lot and expiry. */
function UnitLabel({ unit, today }: { unit: UnitDetail; today: string }) {
  const expiry = expiryText(unit.lot.expires_on, today)
  return (
    <article
      aria-label={`Etiqueta ${unit.code}`}
      className="flex flex-col gap-3 rounded-xl border bg-card px-4 pt-3 pb-4 text-card-foreground"
    >
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span className="font-mono text-lg tracking-wider tabular-nums">
          {unit.code}
        </span>
        <span className="text-base font-medium">{statusLine(unit)}</span>
      </div>
      <p className="text-3xl font-medium tracking-tight tabular-nums">
        {formatBrl(unit.sale_price_cents)}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-base">
        {unit.lot.code && (
          <>
            <dt className="text-muted-foreground">Lote</dt>
            <dd className="font-mono">{unit.lot.code}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Validade</dt>
        <dd
          className={unit.expired ? "font-medium text-destructive" : undefined}
        >
          {expiry ?? "Sem validade"}
        </dd>
        {unit.cost_cents !== null && (
          <>
            <dt className="text-muted-foreground">Custo</dt>
            <dd className="tabular-nums">{formatBrl(unit.cost_cents)}</dd>
          </>
        )}
      </dl>
    </article>
  )
}

const MOVEMENT_WORDS: Record<Movement["kind"], string> = {
  received: "Entrada",
  written_off: "Baixa",
  returned: "Devolução",
  transferred_out: "Saiu em transferência",
  transferred_in: "Chegou por transferência",
  transfer_returned: "Voltou de transferência",
  sold: "Venda",
  count_adjusted: "Ajuste de contagem",
}

/**
 * Where a movement happened: "Natal → Janduís" when it went between stores
 * (a transfer, a count bringing it over), else the one store.
 */
function movementPlace(movement: Movement): string | null {
  const from = movement.from_store?.name
  const to = movement.to_store?.name
  if (from && to && from !== to) return `${from} → ${to}`
  return to ?? from ?? null
}

/** The documents behind movements that have a page of their own. */
const REFERENCE_PAGES: Partial<
  Record<ReferenceKind, { href: (id: string) => string; label: string }>
> = {
  entry: { href: paths.stock.entry.getHref, label: "Ver entrada" },
  transfer: { href: paths.stock.transfer.getHref, label: "Ver transferência" },
  count: { href: paths.stock.count.getHref, label: "Ver contagem" },
  sale: { href: paths.sales.sale.getHref, label: "Ver venda" },
}

/** The document behind a movement, when it has a page: entry, transfer, count, sale. */
function ReferenceLink({ movement }: { movement: Movement }) {
  const reference = movement.reference
  const page = reference ? REFERENCE_PAGES[reference.kind] : undefined
  const target =
    reference && page
      ? { to: page.href(reference.id), label: page.label }
      : null
  if (!target) return null
  return (
    <Link
      to={target.to}
      className="self-start text-sm text-link underline-offset-4 hover:underline"
    >
      {target.label}
    </Link>
  )
}

function History({ history }: { history: readonly Movement[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">Histórico</h2>
      <ol className="flex flex-col overflow-hidden rounded-2xl border">
        {history.toReversed().map((movement) => {
          const store = movementPlace(movement)
          return (
            <li
              key={`${movement.kind}-${movement.at}`}
              className="flex flex-col gap-0.5 border-b px-4 py-3 last:border-b-0"
            >
              <span className="text-base font-medium">
                {MOVEMENT_WORDS[movement.kind]}
                {movement.reason &&
                  ` (${writeOffReasonWords(movement.reason)})`}
                {store && ` · ${store}`}
              </span>
              <span className="text-sm text-muted-foreground tabular-nums">
                {formatMoment(movement.at)} · {movement.by.display_name}
              </span>
              {movement.note && (
                <span className="text-sm">{movement.note}</span>
              )}
              <ReferenceLink movement={movement} />
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** "Imprimir etiqueta" (a unit in stock: a lost or smudged label) and "Dar baixa". */
function UnitActions(props: {
  canWriteOff: boolean
  onStart: (task: UnitTask) => void
}) {
  return (
    <div className="grid auto-cols-fr grid-flow-col gap-2">
      <PrintLabelsButton
        variant="outline"
        label="Imprimir etiqueta"
        onClick={() => props.onStart("print")}
      />
      {props.canWriteOff && (
        <Button
          size="lg"
          variant="outline"
          onClick={() => props.onStart("write-off")}
        >
          <HugeiconsIcon
            icon={PackageRemoveIcon}
            data-icon="inline-start"
            aria-hidden
          />
          Dar baixa
        </Button>
      )}
    </div>
  )
}

type UnitTask = "write-off" | "print"

function UnitContent({ unit }: { unit: UnitDetail }) {
  const user = useUser()
  const today = companyToday()
  // One overlay at a time: the label overlay and the write-off share it.
  const { task, key, start, overlay } = useOverlayTask<UnitTask>()
  const store = unit.store
  const inStock = unit.status === "in_stock" && store !== null
  const canWriteOff = hasPermission(user, PERMISSIONS.stockManage) && inStock
  const rollSetting = useRollLabelSetting()
  const title = variantTitle(unit.variant)
  const transit = unitTransit(unit)
  return (
    <Page
      title={title}
      tabTitle={`Etiqueta ${unit.code}`}
      description={unit.variant.product.brand?.name}
      back={BACK}
      primaryAction={
        // Nothing to do for a unit that left: no empty bar at the bottom.
        inStock && <UnitActions canWriteOff={canWriteOff} onStart={start} />
      }
    >
      {unit.expired && unit.status === "in_stock" && unit.lot.expires_on && (
        <Alert variant="destructive">
          <HugeiconsIcon icon={Alert02Icon} aria-hidden />
          <AlertTitle>Vencido em {formatDay(unit.lot.expires_on)}</AlertTitle>
          <AlertDescription>
            Não pode ser vendido. Só sai do estoque por baixa.
          </AlertDescription>
        </Alert>
      )}
      <UnitLabel unit={unit} today={today} />
      {transit && (
        <Link
          to={paths.stock.transfer.getHref(transit.transferId)}
          className={buttonVariants({ variant: "outline", size: "lg" })}
        >
          Ver transferência
        </Link>
      )}
      <Link
        to={paths.stock.variant.getHref(unit.variant.id)}
        className={buttonVariants({ variant: "outline", size: "lg" })}
      >
        Ver estoque deste produto
      </Link>
      <History history={unit.history} />
      {task === "write-off" && store && (
        <WriteOffOverlay
          key={key}
          {...overlay}
          storeId={store.id}
          code={unit.code}
          subject={title}
        />
      )}
      {task === "print" && (
        <PrintLabelsTask
          key={key}
          {...overlay}
          labels={[unitLabel(unit)]}
          fileName={`etiqueta-${unit.code}`}
          rollSetting={rollSetting}
        />
      )}
    </Page>
  )
}

/**
 * What scanning a label opens: the unit's product and variant, status in
 * words, store, price there, lot and expiry (an expired unit says so and
 * how it leaves), cost and history. In stock: "Imprimir etiqueta" (this
 * unit's label again) and, with `stock.manage`, "Dar baixa".
 *
 * @example <UnitScreen code="7K3QX9A" />
 */
export function UnitScreen({ code }: { code: string }) {
  const read = readUnitLabel(code)
  // A typed address with a typo never reaches the API (it would answer 422).
  if (read.kind !== "unit")
    return (
      <Page title="Código inválido" back={BACK}>
        <p className="text-base text-muted-foreground">
          “{code}” não é um código de etiqueta válido: algum caractere está
          errado. Leia a etiqueta de novo pelo Estoque.
        </p>
      </Page>
    )
  return <LoadedUnit code={read.code} />
}

function LoadedUnit({ code }: { code: string }) {
  return (
    <QueryPage
      describe={inventoryErrorMessage}
      query={useUnit(code)}
      title="Unidade"
      back={BACK}
    >
      {(unit) => <UnitContent unit={unit} />}
    </QueryPage>
  )
}
