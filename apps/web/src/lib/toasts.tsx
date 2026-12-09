import { createContext, useCallback, useContext, type ReactNode } from "react"

import { createToastManager, type ToastManager } from "@/components/ui/toast"

// Thin project interface over Base UI's toast manager (CLAUDE.md
// "Dependencies"): screens say what happened, not how toasts are built.

export type ToastTone = "success" | "info" | "warning" | "error"

/** A button inside the toast, e.g. "Desfazer"; pressing it also closes the toast. */
export type NoticeAction = {
  label: string
  onAction: () => void
  /**
   * Stays until pressed or dismissed, for offers that don't expire ("Nova
   * versão disponível" / "Atualizar"): never gone before it was seen.
   */
  persistent?: boolean
}

type NoticeBase = {
  /** One short pt-BR sentence: "Senha alterada". */
  title: string
  /** A notice with the same id replaces the one on screen instead of stacking. */
  id?: string
}

// Only quiet notices carry an action: Base UI keeps urgent (warning/error)
// toasts out of the accessibility tree until focused, so a button there
// would be unreachable for screen reader users.
export type Notice =
  | (NoticeBase & { tone: "success" | "info"; action?: NoticeAction })
  | (NoticeBase & { tone: "warning" | "error" })

// Long enough to find and press "Desfazer"; plain notices keep Base UI's 5 s.
const ACTION_TIMEOUT_MS = 8000

/** Something that can show a notice; the app's toast manager in production. */
export type Notifier = Pick<ToastManager, "add">

// Warnings and errors interrupt screen readers; the rest waits its turn.
const URGENT_TONES: ReadonlySet<ToastTone> = new Set(["warning", "error"])

/**
 * Shows `notice` as a toast through `notifier`.
 *
 * @example showToast(toastManager, { tone: "success", title: "Senha alterada" })
 * @example showToast(toastManager, { tone: "success", title: "Acesso desativado", action: { label: "Desfazer", onAction: undo } })
 */
export function showToast(notifier: Notifier, notice: Notice): void {
  const action = "action" in notice ? notice.action : undefined
  notifier.add({
    id: notice.id,
    type: notice.tone,
    title: notice.title,
    priority: URGENT_TONES.has(notice.tone) ? "high" : "low",
    ...(action && {
      // Base UI: 0 = no automatic dismissal.
      timeout: action.persistent ? 0 : ACTION_TIMEOUT_MS,
      actionProps: { children: action.label, onClick: action.onAction },
    }),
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
