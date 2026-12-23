import { useNavigate } from "react-router"

import { paths } from "@/config/paths"
import { useUser } from "@/lib/auth"
import { hasPermission, PERMISSIONS } from "@/lib/authorization"
import { useCurrentStore } from "@/lib/current-store"
import { deviceStorage } from "@/lib/device-storage"
import type { VariantRef } from "@/types/api"

import { addRegisteredToSavedEntry } from "../utils/entry-missed-codes"

/**
 * Whether she can receive stock from here: `stock.manage` and a store in
 * use (without one, "Dar entrada" has nowhere to put it).
 *
 * @example const canReceive = useCanReceiveStock()
 */
export function useCanReceiveStock(): boolean {
  const user = useUser()
  const { store } = useCurrentStore()
  return hasPermission(user, PERMISSIONS.stockManage) && store !== null
}

/**
 * Opens "Dar entrada" with `variant` in it: one unit when it has no line
 * yet, nothing when it has (tapping twice adds no second line; she counts
 * on the entry's page), never a change to a draft awaiting "Tentar de
 * novo". `null` opens the entry as it is (a product with several
 * variations: she picks there).
 *
 * @example const openEntryWith = useOpenEntryWith(); openEntryWith(kaiak25)
 */
export function useOpenEntryWith(): (variant: VariantRef | null) => void {
  const user = useUser()
  const navigate = useNavigate()
  return (variant) => {
    if (variant)
      addRegisteredToSavedEntry(deviceStorage(), user.user_id, variant, null)
    void navigate(paths.stock.newEntry.getHref())
  }
}
