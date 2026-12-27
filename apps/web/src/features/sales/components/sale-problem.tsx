import { ErrorAlert } from "@/components/feedback/error-alert"

/**
 * What stops the sale, in words, where `useFocusFirstProblem` finds it:
 * "Finalizar venda" is pinned at the bottom, far from what it complains
 * about.
 *
 * @example <SaleProblem message="Leia a etiqueta de cada item vendido." />
 */
export function SaleProblem({ message }: { message: string }) {
  return (
    <div data-problem tabIndex={-1} className="outline-none">
      <ErrorAlert message={message} />
    </div>
  )
}
