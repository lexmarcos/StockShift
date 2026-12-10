import { Alert02Icon, PackageRemoveIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "react-router"

import { Page } from "@/components/layouts/page"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { paths } from "@/config/paths"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import type { Movement, UnitDetail } from "@/types/api"
import { formatBrl } from "@/utils/money"

import { useUnit } from "../api/get-unit"
import { formatMoment } from "../utils/dates"
import { companyToday, expiryText, formatDay } from "../utils/expiry"
import { readUnitLabel } from "../utils/read-unit-label"
import { variantTitle } from "../utils/variant-words"
import {
  unitStatusWords,
  writeOffReasonWords,
} from "../utils/write-off-reasons"
import { QueryPage } from "./query-page"
import { WriteOffOverlay } from "./write-off-overlay"

const BACK = { to: paths.stock.home.getHref(), label: "Estoque" }

/** "Em estoque em Natal", "Baixada", "Vendida". */
function statusLine(unit: UnitDetail): string {
  const words = unitStatusWords(unit.status)
  if (unit.status === "in_stock" && unit.store)
    return `${words} em ${unit.store.name}`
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
        <dt className="text-muted-foreground">Custo</dt>
        <dd className="tabular-nums">{formatBrl(unit.cost_cents)}</dd>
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

function History({ history }: { history: readonly Movement[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">Histórico</h2>
      <ol className="flex flex-col overflow-hidden rounded-2xl border">
        {history.toReversed().map((movement) => {
          const store = movement.to_store ?? movement.from_store
          return (
            <li
              key={`${movement.kind}-${movement.at}`}
              className="flex flex-col gap-0.5 border-b px-4 py-3 last:border-b-0"
            >
              <span className="text-base font-medium">
                {MOVEMENT_WORDS[movement.kind]}
                {movement.reason &&
                  ` (${writeOffReasonWords(movement.reason)})`}
                {store && ` · ${store.name}`}
              </span>
              <span className="text-sm text-muted-foreground tabular-nums">
                {formatMoment(movement.at)} · {movement.by.display_name}
              </span>
              {movement.note && (
                <span className="text-sm">{movement.note}</span>
              )}
              {movement.reference?.kind === "entry" && (
                <Link
                  to={paths.stock.entry.getHref(movement.reference.id)}
                  className="self-start text-sm text-link underline-offset-4 hover:underline"
                >
                  Ver entrada
                </Link>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function UnitContent({ unit }: { unit: UnitDetail }) {
  const user = useUser()
  const today = companyToday()
  const { task, key, start, overlay } = useOverlayTask<"write-off">()
  const store = unit.store
  const canWriteOff =
    hasPermission(user, PERMISSIONS.stockManage) &&
    unit.status === "in_stock" &&
    store !== null
  const title = variantTitle(unit.variant)
  return (
    <Page
      title={title}
      tabTitle={`Etiqueta ${unit.code}`}
      description={unit.variant.product.brand?.name}
      back={BACK}
      primaryAction={
        canWriteOff && (
          <Button
            size="lg"
            variant="outline"
            onClick={() => start("write-off")}
          >
            <HugeiconsIcon
              icon={PackageRemoveIcon}
              data-icon="inline-start"
              aria-hidden
            />
            Dar baixa
          </Button>
        )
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
    </Page>
  )
}

/**
 * What scanning a label opens: the unit's product and variant, status in
 * words, store, price there, lot and expiry (an expired unit says so and
 * how it leaves), cost and history. "Dar baixa" with `stock.manage`.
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
    <QueryPage query={useUnit(code)} title="Unidade" back={BACK}>
      {(unit) => <UnitContent unit={unit} />}
    </QueryPage>
  )
}
