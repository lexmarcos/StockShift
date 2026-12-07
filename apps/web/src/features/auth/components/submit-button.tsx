import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

type SubmitButtonProps = {
  pending: boolean
  label: string
  pendingLabel: string
}

/**
 * Full-width primary action that shows its pending state at once and can't
 * be pressed twice.
 *
 * @example <SubmitButton pending={login.isPending} label="Entrar" pendingLabel="Entrando" />
 */
export function SubmitButton({
  pending,
  label,
  pendingLabel,
}: SubmitButtonProps) {
  return (
    <Button
      type="submit"
      size="lg"
      className="w-full"
      disabled={pending}
      aria-busy={pending}
    >
      {pending && <Spinner data-icon="inline-start" />}
      {pending ? pendingLabel : label}
    </Button>
  )
}
