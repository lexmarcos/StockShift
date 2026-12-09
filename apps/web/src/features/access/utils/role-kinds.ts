import type { RoleRef } from "@/types/api"

// Told apart by `system_key`, never by name: default roles can be renamed.

/** The owner role: holds every permission and can't be edited or deleted. */
export function isOwnerRole(role: Pick<RoleRef, "system_key">): boolean {
  return role.system_key === "owner"
}

/** A role every company starts with: editable (except the owner), never deleted. */
export function isDefaultRole(role: Pick<RoleRef, "system_key">): boolean {
  return role.system_key !== null && role.system_key !== undefined
}
