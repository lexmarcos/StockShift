import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

type SuggestionsEmptyProps = {
  title: string
  /** What the suggestion adds, in words ("Avon, Natura, O Boticário e Eudora"). */
  suggestion: string
  actionLabel: string
  pending: boolean
  /** Absent for someone who can't write: only the title shows. */
  onAdd?: () => void
}

/**
 * An empty brand or category list: says so, and offers the suggested set
 * in one tap, naming what it adds.
 *
 * @example <SuggestionsEmpty title="Nenhuma marca ainda" suggestion="Avon, Natura…" actionLabel="Adicionar marcas sugeridas" onAdd={add} pending={false} />
 */
export function SuggestionsEmpty(props: SuggestionsEmptyProps) {
  return (
    <div className="flex flex-col items-start gap-4 rounded-2xl border border-dashed px-4 py-6">
      <div className="flex flex-col gap-1">
        <p className="text-lg font-medium">{props.title}</p>
        {props.onAdd && (
          <p className="text-base text-muted-foreground">
            Comece pelas sugestões: {props.suggestion}. Dá para renomear ou
            apagar depois.
          </p>
        )}
      </div>
      {props.onAdd && (
        <Button
          size="lg"
          variant="secondary"
          disabled={props.pending}
          aria-busy={props.pending}
          onClick={props.onAdd}
        >
          {props.pending && <Spinner data-icon="inline-start" />}
          {props.actionLabel}
        </Button>
      )}
    </div>
  )
}
