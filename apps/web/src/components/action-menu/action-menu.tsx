import { MoreVerticalIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { useState } from "react"

import { SAFE_AREA_BOTTOM } from "@/components/safe-area"
import { Button } from "@/components/ui/button"
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useCoarsePointer } from "@/hooks/use-device-traits"

export type MenuAction = {
  id: string
  label: string
  icon?: IconSvgElement
  destructive?: boolean
  onSelect: () => void
}

export type ActionMenuProps = {
  /** Accessible name of the "⋮" trigger and title of the action sheet. */
  label: string
  actions: readonly MenuAction[]
}

/**
 * The only action menu screens use: a bottom action sheet with large buttons
 * and "Cancelar" on touch devices, a dropdown with a mouse.
 *
 * @example
 * <ActionMenu label="Ações do produto" actions={[
 *   { id: "edit", label: "Editar", onSelect: openEditor },
 *   { id: "delete", label: "Excluir", destructive: true, onSelect: confirmDelete },
 * ]} />
 */
export function ActionMenu(props: ActionMenuProps) {
  const coarse = useCoarsePointer()
  return coarse ? <ActionSheet {...props} /> : <ActionDropdown {...props} />
}

// Base UI injects open/close handlers, aria and ref into `render`, so it must be
// the Button itself, not a wrapper component that would drop those props.
function triggerButton(label: string) {
  return <Button variant="ghost" size="icon" aria-label={label} />
}

const TRIGGER_ICON = <HugeiconsIcon icon={MoreVerticalIcon} />

function ActionSheet({ label, actions }: ActionMenuProps) {
  const [open, setOpen] = useState(false)
  const run = (action: MenuAction) => {
    setOpen(false)
    action.onSelect()
  }
  return (
    <Drawer open={open} onOpenChange={setOpen} showSwipeHandle>
      <DrawerTrigger render={triggerButton(label)}>
        {TRIGGER_ICON}
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>{label}</DrawerTitle>
        </DrawerHeader>
        <DrawerFooter className={SAFE_AREA_BOTTOM}>
          {actions.map((action) => (
            <Button
              key={action.id}
              size="lg"
              variant={action.destructive ? "destructive" : "secondary"}
              onClick={() => run(action)}
            >
              {action.icon && (
                <HugeiconsIcon icon={action.icon} data-icon="inline-start" />
              )}
              {action.label}
            </Button>
          ))}
          <DrawerClose render={<Button size="lg" variant="outline" />}>
            Cancelar
          </DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}

function ActionDropdown({ label, actions }: ActionMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={triggerButton(label)}>
        {TRIGGER_ICON}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          {actions.map((action) => (
            <DropdownMenuItem
              key={action.id}
              variant={action.destructive ? "destructive" : "default"}
              onClick={action.onSelect}
            >
              {action.icon && <HugeiconsIcon icon={action.icon} />}
              {action.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
