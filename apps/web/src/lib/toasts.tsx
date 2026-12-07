import { createContext, useCallback, useContext, type ReactNode } from "react"

import { createToastManager, type ToastManager } from "@/components/ui/toast"

// Thin project interface over Base UI's toast manager (CLAUDE.md
// "Dependencies"): screens say what happened, not how toasts are built.

export type ToastTone = "success" | "info" | "warning" | "error"

export type Notice = {
  tone: ToastTone
  /** One short pt-BR sentence: "Senha alterada". */
  title: string
  /** A notice with the same id replaces the one on screen instead of stacking. */
  id?: string
}

/** Something that can show a notice; the app's toast manager in production. */
export type Notifier = Pick<ToastManager, "add">

// Warnings and errors interrupt screen readers; the rest waits its turn.
const URGENT_TONES: ReadonlySet<ToastTone> = new Set(["warning", "error"])

/**
 * Shows `notice` as a toast through `notifier`.
 *
 * @example showToast(toastManager, { tone: "success", title: "Senha alterada" })
 */
export function showToast(notifier: Notifier, notice: Notice): void {
  notifier.add({
    id: notice.id,
    type: notice.tone,
    title: notice.title,
    priority: URGENT_TONES.has(notice.tone) ? "high" : "low",
  })
}

// Holds the app's manager, which never changes. Base UI's own
// `useToastManager` context changes with every toast, re-rendering its
// readers mid-redirect (a screen calling `useUser` after the session ended).
const NotifierContext = createContext<Notifier | null>(null)

/**
 * Makes `notifier` available to `useShowToast`. Rendered by `AppProvider`.
 *
 * @example <NotifierProvider notifier={toastManager}>{app}</NotifierProvider>
 */
export function NotifierProvider({
  notifier,
  children,
}: {
  notifier: Notifier
  children: ReactNode
}) {
  return <NotifierContext value={notifier}>{children}</NotifierContext>
}

/**
 * `showToast` bound to the app's notifier.
 *
 * @example const notify = useShowToast(); notify({ tone: "success", title: "Senha alterada" })
 */
export function useShowToast(): (notice: Notice) => void {
  const notifier = useContext(NotifierContext)
  if (notifier === null) {
    throw new Error(
      "useShowToast found no notifier: render it under <NotifierProvider> (AppProvider does)"
    )
  }
  return useCallback(
    (notice: Notice) => showToast(notifier, notice),
    [notifier]
  )
}

/**
 * One manager per app (and per test), handed to `AppProvider`.
 *
 * @example const toastManager = createToasts()
 */
export function createToasts(): ToastManager {
  return createToastManager()
}

export type { ToastManager }
