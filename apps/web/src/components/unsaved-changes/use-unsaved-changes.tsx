import { useEffect, useRef, type ReactNode } from "react"
import { useBlocker } from "react-router"

import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { Button } from "@/components/ui/button"

type UnsavedChanges = {
  /** Call right before navigating after a save: nothing is lost then. */
  allowLeaving: () => void
  /** Render once, anywhere on the page. */
  confirmation: ReactNode
}

function LeaveConfirmation(props: {
  open: boolean
  onStay: () => void
  onLeave: () => void
}) {
  const stayRef = useRef<HTMLButtonElement>(null)
  return (
    <ResponsiveOverlay
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onStay()
      }}
      initialFocus={stayRef}
      title="Sair sem salvar?"
      description="O que você preencheu ou mudou aqui será perdido."
      footer={
        <>
          <Button size="lg" variant="destructive" onClick={props.onLeave}>
            Sair sem salvar
          </Button>
          <Button
            ref={stayRef}
            size="lg"
            variant="outline"
            onClick={props.onStay}
          >
            Continuar editando
          </Button>
        </>
      }
    >
      {null}
    </ResponsiveOverlay>
  )
}

/**
 * Asks before a page form with unsaved changes is left: by a link, a tab or
 * the phone's back gesture (our confirmation), and by a reload or closing
 * the tab (the browser's own, which iPhones don't show). A session that ends
 * still goes to the login: the form is gone by then, and so is its blocker.
 *
 * @example
 * const { allowLeaving, confirmation } = useUnsavedChanges(form.formState.isDirty)
 * const submit = async () => { await save(); allowLeaving(); void navigate(href) }
 */
export function useUnsavedChanges(dirty: boolean): UnsavedChanges {
  const allowed = useRef(false)
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty &&
      !allowed.current &&
      currentLocation.pathname !== nextLocation.pathname
  )
  useEffect(() => {
    if (!dirty) return undefined
    const warn = (event: BeforeUnloadEvent) => {
      if (!allowed.current) event.preventDefault()
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])
  return {
    allowLeaving: () => {
      allowed.current = true
    },
    confirmation: (
      <LeaveConfirmation
        open={blocker.state === "blocked"}
        onStay={() => blocker.reset?.()}
        onLeave={() => blocker.proceed?.()}
      />
    ),
  }
}
