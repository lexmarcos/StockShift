import { Button } from "@/components/ui/button"

/** A label read that didn't go through: why, and whether sending it again is safe. */
export type ReadProblem = {
  code: string
  message: string
  /** No answer (or a server error): the request is idempotent, try again. */
  retry: boolean
}

/**
 * "Leituras com problema": the reads of a receipt or a count that didn't
 * go through, each with its message on its own line and "Tentar de novo"
 * when sending again is safe.
 *
 * @example <ReadProblems problems={scans.problems} onRetry={scans.retry} />
 */
export function ReadProblems(props: {
  problems: readonly ReadProblem[]
  onRetry: (code: string) => void
}) {
  if (props.problems.length === 0) return null
  return (
    <section aria-labelledby="read-problems" className="flex flex-col gap-3">
      <h2 id="read-problems" className="text-lg font-medium">
        Leituras com problema
      </h2>
      <ul
        aria-label="Leituras com problema"
        className="flex flex-col overflow-hidden rounded-2xl border"
      >
        {props.problems.map((problem) => (
          <li
            key={problem.code}
            className="flex items-center gap-3 border-b px-4 py-2 last:border-b-0"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-mono text-base tabular-nums">
                {problem.code}
              </span>
              <span className="text-sm font-medium text-destructive">
                {problem.message}
              </span>
            </span>
            {problem.retry && (
              <Button
                variant="outline"
                aria-label={`Tentar ${problem.code} de novo`}
                onClick={() => props.onRetry(problem.code)}
              >
                Tentar de novo
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
