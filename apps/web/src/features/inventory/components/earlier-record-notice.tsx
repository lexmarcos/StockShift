import { useId, type ReactNode } from "react"
import { Link } from "react-router"

import { buttonVariants } from "@/components/ui/button"

/**
 * The entry or transfer being sent turned out to have been sent before, as
 * another one, and nobody heard: says that one is recorded and lets her see
 * it. `children` say what it means for this screen; `actions` go beside the
 * link. `isProblem`: it is what stops the main button, and
 * `useFocusFirstProblem` brings her here.
 *
 * @example <EarlierRecordNotice title="Uma entrada anterior…" isProblem link={{ to, label: "Ver entrada" }}>…</EarlierRecordNotice>
 */
export function EarlierRecordNotice(props: {
  title: string
  isProblem: boolean
  link: { to: string; label: string }
  children: ReactNode
  actions: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      data-problem={props.isProblem || undefined}
      tabIndex={-1}
      className="flex flex-col gap-3 rounded-2xl border px-4 py-3 outline-none"
    >
      <div role="alert" className="flex flex-col gap-2 text-base">
        <p id={id} className="font-medium">
          {props.title}
        </p>
        {props.children}
      </div>
      <div className="flex flex-wrap gap-2">
        {props.actions}
        <Link
          to={props.link.to}
          className={buttonVariants({ variant: "outline", size: "lg" })}
        >
          {props.link.label}
        </Link>
      </div>
    </section>
  )
}
