/** What a task overlay gets from the screen that opened it. */
export type OverlayTaskProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** After the close animation: the screen unmounts the task (and its state). */
  onClosed: () => void
}
