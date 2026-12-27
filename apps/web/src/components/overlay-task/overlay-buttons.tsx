import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

type PendingButtonProps = {
  pending: boolean
  label: string
  pendingLabel: string
  variant?: "default" | "outline" | "ghost" | "destructive"
  form?: string
  /** The id of what pressing it is about, for a screen reader. */
  describedBy?: string
  onClick?: () => void
}

/**
 * Footer action that shows its pending state and can't be pressed twice.
 *
 * @example <PendingButton form="role-form" pending={save.isPending} label="Salvar papel" pendingLabel="Salvando papel" />
 */
export function PendingButton(props: PendingButtonProps) {
  return (
    <Button
      type={props.form ? "submit" : "button"}
      form={props.form}
      size="lg"
      variant={props.variant}
      disabled={props.pending}
      aria-busy={props.pending}
      aria-describedby={props.describedBy}
      onClick={props.onClick}
    >
      {props.pending && <Spinner data-icon="inline-start" />}
      {props.pending ? props.pendingLabel : props.label}
    </Button>
  )
}

/** Closes an overlay whose task is done ("Concluir"). */
export function DoneButton({ onDone }: { onDone: () => void }) {
  return (
    <Button size="lg" onClick={onDone}>
      Concluir
    </Button>
  )
}
