import { ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId, useState } from "react"

import { ROW_LINK_CLASS } from "@/components/row-link"
import type { UnexpectedUnit, UnitLine } from "@/types/api"
import { unitCount, variantTitle } from "@/utils/variant-words"

import { unexpectedWords } from "../utils/move-words"
import { groupByVariant, type UnitGroup } from "../utils/unit-groups"
import { UnitLineRow } from "./unit-line-row"

function MissingGroup({ group }: { group: UnitGroup }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  return (
    <li className="border-b last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        className={`${ROW_LINK_CLASS} w-full text-left`}
        onClick={() => setOpen(!open)}
      >
        <HugeiconsIcon
          icon={open ? ArrowDown01Icon : ArrowRight01Icon}
          className="size-5 shrink-0"
          aria-hidden
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-medium">
            {variantTitle(group.variant)}
          </span>
          {group.variant.product.brand && (
            <span className="text-sm text-muted-foreground">
              {group.variant.product.brand.name}
            </span>
          )}
        </span>
        <span className="shrink-0 text-base tabular-nums">
          {unitCount(group.units.length)}
        </span>
      </button>
      {open && (
        <ul
          id={listId}
          aria-label={`Etiquetas de ${variantTitle(group.variant)}`}
          className="flex flex-col border-t"
        >
          {group.units.map((unit) => (
            <UnitLineRow
              key={unit.code}
              unit={unit}
              showProduct={false}
              note={unit.lot.code ? `Lote ${unit.lot.code}` : undefined}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

/**
 * The units a count expected and didn't find, grouped by product and
 * variation (with how many), each group opening to its labels: the list
 * may be long.
 *
 * @example <MissingUnits title="Faltando" units={count.missing} />
 */
export function MissingUnits(props: {
  title: string
  units: readonly UnitLine[]
}) {
  if (props.units.length === 0) return null
  return (
    <section aria-labelledby="count-missing" className="flex flex-col gap-3">
      <h2 id="count-missing" className="text-lg font-medium">
        {props.title} ({props.units.length})
      </h2>
      <ul
        aria-label={props.title}
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {groupByVariant(props.units).map((group) => (
          <MissingGroup key={group.variant.id} group={group} />
        ))}
      </ul>
    </section>
  )
}

/**
 * Units read that the store shouldn't have, each saying why (in another
 * store's stock, in a transfer, sold, written off).
 *
 * @example <UnexpectedUnits units={count.unexpected} />
 */
export function UnexpectedUnits(props: { units: readonly UnexpectedUnit[] }) {
  if (props.units.length === 0) return null
  return (
    <section aria-labelledby="count-unexpected" className="flex flex-col gap-3">
      <h2 id="count-unexpected" className="text-lg font-medium">
        Não esperadas ({props.units.length})
      </h2>
      <ul
        aria-label="Não esperadas"
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {props.units.map(({ unit, why }) => (
          <UnitLineRow
            key={unit.code}
            unit={unit}
            note={unexpectedWords(why)}
          />
        ))}
      </ul>
    </section>
  )
}
