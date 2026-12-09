import { Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactNode, RefObject } from "react"

import { SAFE_AREA_BOTTOM } from "@/components/safe-area"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import { useCompactViewport } from "@/hooks/use-device-traits"

export type ResponsiveOverlayProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  /** Primary actions. On phones they sit at the bottom, in thumb reach. */
  footer?: ReactNode
  /**
   * Blocking flows that must not be swiped away. Phones get a full-screen
   * modal (the only modal allowed there); desktops a regular dialog.
   */
  fullscreen?: boolean
  /**
   * Runs once the close animation ended and the content left the page: the
   * moment to drop what the overlay showed (e.g. a temporary password).
   */
  onClosed?: () => void
  /**
   * What gets focus on open. Confirmations of irreversible actions point it
   * at "Cancelar", so Enter never destroys by accident.
   */
  initialFocus?: RefObject<HTMLElement | null>
}

function closedHandler(onClosed?: () => void) {
  if (!onClosed) return undefined
  return (open: boolean) => {
    if (!open) onClosed()
  }
}

/**
 * The only way screens open an overlay: bottom drawer on phones (close with X
 * or a downward swipe), centered dialog on desktop.
 *
 * @example
 * <ResponsiveOverlay open={open} onOpenChange={setOpen} title="Novo produto"
 *   footer={<Button type="submit" form="product-form">Salvar</Button>}>
 *   <ProductForm id="product-form" />
 * </ResponsiveOverlay>
 */
export function ResponsiveOverlay(props: ResponsiveOverlayProps) {
  const compact = useCompactViewport()
  if (compact && !props.fullscreen) return <OverlayAsDrawer {...props} />
  return <OverlayAsDialog {...props} fullscreen={compact} />
}

function OverlayAsDrawer(props: ResponsiveOverlayProps) {
  return (
    <Drawer
      open={props.open}
      onOpenChange={props.onOpenChange}
      onOpenChangeComplete={closedHandler(props.onClosed)}
      showSwipeHandle
    >
      <DrawerContent initialFocus={props.initialFocus}>
        <DrawerHeader className="flex-row items-start justify-between gap-2 group-data-[swipe-axis=y]/drawer-popup:text-left">
          <div className="flex min-w-0 flex-col gap-1">
            <DrawerTitle>{props.title}</DrawerTitle>
            {props.description && (
              <DrawerDescription>{props.description}</DrawerDescription>
            )}
          </div>
          <DrawerClose
            render={<Button variant="ghost" size="icon" aria-label="Fechar" />}
          >
            <HugeiconsIcon icon={Cancel01Icon} />
          </DrawerClose>
        </DrawerHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4">
          {props.children}
        </div>
        {props.footer && (
          <DrawerFooter className={SAFE_AREA_BOTTOM}>
            {props.footer}
          </DrawerFooter>
        )}
      </DrawerContent>
    </Drawer>
  )
}

// Fullscreen resets position and size; rounded-none because a full-screen
// surface with rounded corners shows the page behind them.
const FULLSCREEN_LAYOUT =
  "top-0 left-0 flex h-dvh max-h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col rounded-none sm:max-w-none"

function OverlayAsDialog(props: ResponsiveOverlayProps) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      onOpenChangeComplete={closedHandler(props.onClosed)}
    >
      <DialogContent
        initialFocus={props.initialFocus}
        data-fullscreen={props.fullscreen ? "" : undefined}
        className={props.fullscreen ? FULLSCREEN_LAYOUT : undefined}
      >
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          {props.description && (
            <DialogDescription>{props.description}</DialogDescription>
          )}
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">{props.children}</div>
        {props.footer && (
          <DialogFooter
            className={props.fullscreen ? SAFE_AREA_BOTTOM : undefined}
          >
            {props.footer}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
