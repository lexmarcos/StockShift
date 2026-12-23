import { Delete02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "react-router"

import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

import type { CatalogLookup } from "../catalog-lookup"
import type { EntryDraft, MissedCode } from "../utils/entry-draft"
import { CodeDigits } from "./code-digits"

type MissedActions = {
  catalog: CatalogLookup
  retrying: ReadonlySet<string>
  onRetry: (code: string) => void
  onForget: (code: string) => void
}

function readsWords(reads: number): string {
  return reads === 1 ? "lido 1 vez" : `lido ${reads} vezes`
}

/** "Cadastrar produto" for a code no product has; "Buscar de novo" after no answer. */
function MissedAction(props: MissedActions & { missed: MissedCode }) {
  const { code, lookupFailed } = props.missed
  if (!lookupFailed) {
    const href = props.catalog.newProductHref(code)
    if (!href) return null
    return (
      <Link to={href} className={buttonVariants({ variant: "outline" })}>
        Cadastrar produto
      </Link>
    )
  }
  const pending = props.retrying.has(code)
  return (
    <Button
      variant="outline"
      disabled={pending}
      aria-busy={pending}
      onClick={() => props.onRetry(code)}
    >
      {pending && <Spinner data-icon="inline-start" />}
      {pending ? "Buscando" : "Buscar de novo"}
    </Button>
  )
}

function MissedRow(props: MissedActions & { missed: MissedCode }) {
  const { code, reads } = props.missed
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3 last:border-b-0">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-base">
          <CodeDigits code={code} />
        </span>
        <span className="text-sm text-muted-foreground">
          {readsWords(reads)}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <MissedAction {...props} />
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Tirar ${code} da lista`}
          onClick={() => props.onForget(code)}
        >
          <HugeiconsIcon icon={Delete02Icon} aria-hidden />
        </Button>
      </div>
    </li>
  )
}

function MissedList(
  props: MissedActions & {
    title: string
    hint: string
    codes: readonly MissedCode[]
  }
) {
  if (props.codes.length === 0) return null
  const heading = `${props.title} (${props.codes.length})`
  return (
    <section aria-label={heading} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-medium">{heading}</h3>
        <p className="text-base text-muted-foreground">{props.hint}</p>
      </div>
      <ul className="flex flex-col overflow-hidden rounded-2xl border">
        {props.codes.map((missed) => (
          <MissedRow key={missed.code} {...props} missed={missed} />
        ))}
      </ul>
    </section>
  )
}

/**
 * Codes the scanner read that didn't become lines, apart from the lines:
 * "Sem cadastro" (no product has them: register it and it comes back with
 * the units read, or ask whoever registers) and "Não deu para buscar"
 * (no answer: "Buscar de novo"). Each can leave the list.
 *
 * @example <MissedCodesSection draft={draft} catalog={catalog} retrying={scans.retrying} onRetry={scans.retry} onForget={forget} />
 */
export function MissedCodesSection(
  props: MissedActions & { draft: EntryDraft }
) {
  const { draft, ...actions } = props
  return (
    <>
      <MissedList
        {...actions}
        title="Sem cadastro"
        hint={
          actions.catalog.canRegister
            ? "Separe estes itens. Cadastre o produto e ele volta para esta entrada com as unidades lidas."
            : "Separe estes itens. Peça a quem cadastra produtos para incluir estes. A entrada fica guardada aqui."
        }
        codes={draft.missedCodes.filter((m) => !m.lookupFailed)}
      />
      <MissedList
        {...actions}
        title="Não deu para buscar"
        hint="O servidor não respondeu. Confira a internet e busque de novo."
        codes={draft.missedCodes.filter((m) => m.lookupFailed)}
      />
    </>
  )
}
