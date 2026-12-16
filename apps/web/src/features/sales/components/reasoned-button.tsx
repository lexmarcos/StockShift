import { useId, type ReactNode } from "react"

import { Button } from "@/components/ui/button"

/**
 * A secondary action that says in words why it can't be used now
 * (`problem`), instead of a button that is just grey.
 *
 * @example <ReasonedButton problem="Para cobrar por link: …" onPress={ask}>Cobrar por link</ReasonedButton>
 */
export function ReasonedButton(props: {
  problem: string | null
  onPress: () => void
  children: ReactNode
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <Button
        variant="secondary"
        size="lg"
        disabled={props.problem !== null}
        aria-describedby={props.problem ? id : undefined}
        onClick={props.onPress}
      >
        {props.children}
      </Button>
      {props.problem && (
        <p id={id} className="text-base text-muted-foreground">
          {props.problem}
        </p>
      )}
    </div>
  )
}
