import { useState } from "react"

import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"

/**
 * The one overlay task a screen runs at a time (CLAUDE.md "Overlays"). The
 * task unmounts once its overlay finished closing, dropping what it held (a
 * temporary password, a form's values); `key` changes on every `start`, so
 * a new task is a fresh mount even if one starts before the last one's
 * close animation ended.
 *
 * @example const { task, key, start, overlay } = useOverlayTask<UserTask>()
 */
export function useOverlayTask<T>() {
  const [current, setCurrent] = useState<{ task: T; key: number } | null>(null)
  const [open, setOpen] = useState(false)
  const start = (task: T) => {
    setCurrent((previous) => ({ task, key: (previous?.key ?? 0) + 1 }))
    setOpen(true)
  }
  const overlay: OverlayTaskProps = {
    open,
    onOpenChange: setOpen,
    onClosed: () => setCurrent(null),
  }
  return { task: current?.task ?? null, key: current?.key ?? 0, start, overlay }
}
