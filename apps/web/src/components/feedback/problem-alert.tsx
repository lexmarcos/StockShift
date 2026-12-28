import { ErrorAlert } from "@/components/feedback/error-alert"

/**
 * What stops a screen's main button, in words, where
 * `useFocusFirstProblem` finds it: the button is pinned at the bottom, far
 * from what it complains about.
 *
 * @example <ProblemAlert message="Leia a etiqueta de cada item vendido." />
 */
export function ProblemAlert({ message }: { message: string }) {
  return (
    <div data-problem tabIndex={-1} className="outline-none">
      <ErrorAlert message={message} />
    </div>
  )
}
