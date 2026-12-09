import { http, HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { apiUrl } from "@/testing/api-url"
import type { FakeAuthApi } from "@/testing/fake-auth-api"
import { createHold, problem, type Hold } from "@/testing/fake-http"
import type {
  CreateRoleRequest,
  CreateUserRequest,
  RoleView,
  SystemRole,
  UpdateRoleRequest,
  UpdateUserRequest,
  UserView,
} from "@/types/api"

export type AccessRoute =
  | "users"
  | "createUser"
  | "updateUser"
  | "disableUser"
  | "enableUser"
  | "resetPassword"
  | "roles"
  | "permissions"
  | "createRole"
  | "updateRole"
  | "deleteRole"

export type AccessFailure = { status: number; detail?: string } | "network"

// What the fake accepts; a body the real API would reject fails the test.
const createUserBody: z.ZodType<CreateUserRequest> = z.strictObject({
  email: z.string(),
  display_name: z.string(),
  role_ids: z.array(z.string()).optional(),
})
const updateUserBody: z.ZodType<UpdateUserRequest> = z.strictObject({
  display_name: z.string().nullable().optional(),
  role_ids: z.array(z.string()).nullable().optional(),
})
const createRoleBody: z.ZodType<CreateRoleRequest> = z.strictObject({
  name: z.string(),
  permissions: z.array(z.string()).optional(),
})
const updateRoleBody: z.ZodType<UpdateRoleRequest> = z.strictObject({
  name: z.string().nullable().optional(),
  permissions: z.array(z.string()).nullable().optional(),
})

export const PERMISSION_CATALOG = ["roles.manage", "users.manage"]

type Role = Omit<RoleView, "user_count">
type User = Omit<UserView, "roles"> & { roleIds: string[] }

const DEFAULT_ROLES: Role[] = [
  {
    id: "role-owner",
    name: "Dono",
    system_key: "owner",
    permissions: PERMISSION_CATALOG,
  },
  {
    id: "role-manager",
    name: "Gerente",
    system_key: "manager",
    permissions: ["users.manage"],
  },
  {
    id: "role-stock",
    name: "Operador de estoque",
    system_key: "stock_operator",
    permissions: [],
  },
  {
    id: "role-seller",
    name: "Vendedor",
    system_key: "seller",
    permissions: [],
  },
]

/** Role id of a default role, for `withUser({ roles: [roleId("owner")] })`. */
export function roleId(key: SystemRole): string {
  const role = DEFAULT_ROLES.find((candidate) => candidate.system_key === key)
  if (!role) throw new Error(`no default role ${key}`)
  return role.id
}

/**
 * In-memory stand-in for the API's user and role management, sharing the
 * session of a `FakeAuthApi`. It enforces the rules the screens react to,
 * with the API's real English details (identity `manage.rs`, `users.rs`,
 * migration 0006): self-rules, last active owner, owner role immutable,
 * default roles kept, role in use, duplicate e-mail and role name, 404 for
 * unknown ids. Escalation (403) is left to `failWith`.
 *
 * @example
 * const access = new FakeAccessApi(auth).withUser({ id: "u-2", email: "bia@acme.com", display_name: "Bia" })
 * renderApp("/conta/usuarios", { api: auth, access })
 */
export class FakeAccessApi {
  readonly requests: Array<{ route: AccessRoute; id?: string; body: unknown }> =
    []
  /** Every temporary password handed out, in order. */
  readonly issuedPasswords: string[] = []
  private readonly roles: Role[] = DEFAULT_ROLES.map((role) => ({ ...role }))
  private readonly users: User[] = []
  private readonly failures = new Map<AccessRoute, AccessFailure>()
  private readonly holds = new Map<AccessRoute, Hold>()
  private readonly auth: FakeAuthApi

  constructor(auth: FakeAuthApi) {
    this.auth = auth
  }

  withUser(input: {
    id: string
    email: string
    display_name: string
    roles?: string[]
    status?: UserView["status"]
    must_change_password?: boolean
  }): this {
    this.users.push({
      id: input.id,
      email: input.email,
      display_name: input.display_name,
      status: input.status ?? "active",
      must_change_password: input.must_change_password ?? false,
      created_at: "2026-12-01T12:00:00Z",
      roleIds: input.roles ?? [],
    })
    return this
  }

  withRole(role: { id: string; name: string; permissions?: string[] }): this {
    this.roles.push({
      ...role,
      permissions: role.permissions ?? [],
      system_key: null,
    })
    return this
  }

  failWith(route: AccessRoute, failure: AccessFailure): this {
    this.failures.set(route, failure)
    return this
  }

  recover(route: AccessRoute): this {
    this.failures.delete(route)
    return this
  }

  hold(route: AccessRoute): () => void {
    const hold = createHold()
    this.holds.set(route, hold)
    return hold.release
  }

  user(id: string): UserView {
    const user = this.users.find((candidate) => candidate.id === id)
    if (!user) throw new Error(`FakeAccessApi has no user ${id}`)
    return this.view(user)
  }

  roleNamed(name: string): RoleView | undefined {
    const role = this.roles.find((candidate) => candidate.name === name)
    return role && this.roleView(role)
  }

  handlers(): HttpHandler[] {
    const on = (
      method: "get" | "post" | "patch" | "delete",
      path: string,
      route: AccessRoute,
      answer: (body: unknown, id: string) => Response
    ) =>
      http[method](apiUrl(path), ({ request, params }) =>
        this.handle(route, request, String(params.id ?? ""), answer)
      )
    return [
      on("get", "/users", "users", () => this.listUsers()),
      on("post", "/users", "createUser", (body) => this.createUser(body)),
      on("patch", "/users/:id", "updateUser", (body, id) =>
        this.updateUser(id, body)
      ),
      on("post", "/users/:id/disable", "disableUser", (_, id) =>
        this.setStatus(id, "disabled")
      ),
      on("post", "/users/:id/enable", "enableUser", (_, id) =>
        this.setStatus(id, "active")
      ),
      on("post", "/users/:id/password-reset", "resetPassword", (_, id) =>
        this.resetPassword(id)
      ),
      on("get", "/roles", "roles", () => this.listRoles()),
      on("get", "/permissions", "permissions", () => this.listPermissions()),
      on("post", "/roles", "createRole", (body) => this.createRole(body)),
      on("patch", "/roles/:id", "updateRole", (body, id) =>
        this.updateRole(id, body)
      ),
      on("delete", "/roles/:id", "deleteRole", (_, id) => this.deleteRole(id)),
    ]
  }

  private async handle(
    route: AccessRoute,
    request: Request,
    id: string,
    answer: (body: unknown, id: string) => Response
  ) {
    const text = await request.text()
    const body: unknown = text === "" ? undefined : JSON.parse(text)
    this.requests.push({ route, id: id || undefined, body })
    const hold = this.holds.get(route)
    this.holds.delete(route)
    await hold?.promise
    if (this.auth.sessionUser() === null)
      return problem(401, "authentication required")
    const failure = this.failures.get(route)
    if (failure === "network") return HttpResponse.error()
    if (failure)
      return problem(failure.status, failure.detail ?? "scripted failure")
    return answer(body, id)
  }

  // --- users

  private listUsers(): Response {
    const denied = this.require("users.manage")
    if (denied) return denied
    return HttpResponse.json(this.users.map((user) => this.view(user)))
  }

  private createUser(body: unknown): Response {
    const input = createUserBody.parse(body)
    if (this.users.some((user) => user.email === input.email))
      return problem(409, "email already registered")
    const missing = this.missingRole(input.role_ids ?? [])
    if (missing) return missing
    const id = `user-${this.users.length + 1}`
    this.withUser({
      ...input,
      id,
      roles: input.role_ids,
      must_change_password: true,
    })
    const temporary_password = this.issuePassword()
    return HttpResponse.json(
      { user: this.user(id), temporary_password },
      { status: 201 }
    )
  }

  private updateUser(id: string, body: unknown): Response {
    const input = updateUserBody.parse(body)
    if (input.role_ids && this.isSelf(id))
      return problem(
        409,
        "you can't change your own roles; ask another manager"
      )
    const user = this.users.find((candidate) => candidate.id === id)
    if (!user) return problem(404, `user ${id} not found`)
    if (input.role_ids) {
      const missing = this.missingRole(input.role_ids)
      if (missing) return missing
      if (this.wouldLoseLastOwner(user, { roleIds: input.role_ids }))
        return this.lastOwner()
      user.roleIds = input.role_ids
    }
    if (input.display_name) user.display_name = input.display_name
    return HttpResponse.json(this.view(user))
  }

  private setStatus(id: string, status: UserView["status"]): Response {
    if (status === "disabled" && this.isSelf(id))
      return problem(409, "you can't disable yourself")
    const user = this.users.find((candidate) => candidate.id === id)
    if (!user) return problem(404, `user ${id} not found`)
    if (this.wouldLoseLastOwner(user, { status })) return this.lastOwner()
    user.status = status
    return new HttpResponse(null, { status: 204 })
  }

  private resetPassword(id: string): Response {
    if (this.isSelf(id))
      return problem(409, "change your own password with POST /auth/password")
    const user = this.users.find((candidate) => candidate.id === id)
    if (!user) return problem(404, `user ${id} not found`)
    user.must_change_password = true
    return HttpResponse.json({ temporary_password: this.issuePassword() })
  }

  // --- roles

  private listRoles(): Response {
    const me = this.auth.sessionUser()
    const allowed = ["users.manage", "roles.manage"].some((code) =>
      me?.permissions.includes(code)
    )
    if (!allowed)
      return problem(
        403,
        "missing permission: needs users.manage or roles.manage"
      )
    return HttpResponse.json(this.roles.map((role) => this.roleView(role)))
  }

  private listPermissions(): Response {
    return this.require("roles.manage") ?? HttpResponse.json(PERMISSION_CATALOG)
  }

  private createRole(body: unknown): Response {
    const input = createRoleBody.parse(body)
    if (this.roles.some((role) => role.name === input.name))
      return problem(409, "a role with this name already exists in the company")
    const id = `role-${this.roles.length + 1}`
    this.withRole({ id, name: input.name, permissions: input.permissions })
    return HttpResponse.json(this.roleView(this.roleById(id)), { status: 201 })
  }

  private updateRole(id: string, body: unknown): Response {
    const input = updateRoleBody.parse(body)
    const role = this.roles.find((candidate) => candidate.id === id)
    if (!role) return problem(404, `role ${id} not found`)
    if (role.system_key === "owner" && input.permissions)
      return problem(
        409,
        "the owner role holds every permission; its permissions can't be edited"
      )
    if (role.system_key === "owner")
      return problem(409, "the owner role can't be renamed or deleted")
    if (
      input.name &&
      this.roles.some((other) => other.id !== id && other.name === input.name)
    )
      return problem(409, "a role with this name already exists in the company")
    if (input.name) role.name = input.name
    if (input.permissions) role.permissions = input.permissions.toSorted()
    return HttpResponse.json(this.roleView(role))
  }

  private deleteRole(id: string): Response {
    const role = this.roles.find((candidate) => candidate.id === id)
    if (!role) return problem(404, `role ${id} not found`)
    if (role.system_key === "owner")
      return problem(409, "the owner role can't be renamed or deleted")
    if (role.system_key)
      return problem(409, `default role ${role.name} can't be deleted`)
    if (this.holders(id) > 0)
      return problem(409, `role ${id} is assigned to users; unassign it first`)
    this.roles.splice(this.roles.indexOf(role), 1)
    return new HttpResponse(null, { status: 204 })
  }

  // --- helpers

  private require(permission: string): Response | null {
    if (this.auth.sessionUser()?.permissions.includes(permission)) return null
    return problem(403, `missing permission ${permission}`)
  }

  private isSelf(id: string): boolean {
    return this.auth.sessionUser()?.user_id === id
  }

  private missingRole(ids: readonly string[]): Response | null {
    const unknown = ids.find((id) => !this.roles.some((role) => role.id === id))
    return unknown === undefined
      ? null
      : problem(404, `role ${unknown} not found`)
  }

  private wouldLoseLastOwner(
    user: User,
    change: { roleIds?: string[]; status?: UserView["status"] }
  ): boolean {
    const after = { ...user, ...change }
    const isActiveOwner = (candidate: User) =>
      candidate.status === "active" &&
      candidate.roleIds.includes(roleId("owner"))
    const owners = this.users.filter((candidate) =>
      isActiveOwner(candidate.id === user.id ? after : candidate)
    )
    return owners.length === 0
  }

  private lastOwner(): Response {
    const tenant = this.auth.sessionUser()?.tenant_id ?? "?"
    return problem(409, `company ${tenant} must keep at least one active owner`)
  }

  private issuePassword(): string {
    const password = `tmp${this.issuedPasswords.length + 1}-abcd-efgh-jkmn`
    this.issuedPasswords.push(password)
    return password
  }

  private holders(id: string): number {
    return this.users.filter((user) => user.roleIds.includes(id)).length
  }

  private roleById(id: string): Role {
    const role = this.roles.find((candidate) => candidate.id === id)
    if (!role) throw new Error(`FakeAccessApi has no role ${id}`)
    return role
  }

  private roleView(role: Role): RoleView {
    return { ...role, user_count: this.holders(role.id) }
  }

  private view(user: User): UserView {
    const { roleIds, ...rest } = user
    const roles = this.roles
      .filter((role) => roleIds.includes(role.id))
      .map(({ id, name, system_key }) => ({ id, name, system_key }))
      .toSorted((a, b) => a.name.localeCompare(b.name))
    return { ...rest, roles }
  }
}
