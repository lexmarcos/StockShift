import { screen } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"

import { FakeAccessApi, roleId } from "@/testing/fake-access-api"
import { FakeAuthApi } from "@/testing/fake-auth-api"
import type { Device } from "@/testing/render-app"

export const OWNER_ID = "6f1c2a52-4f3e-4a59-9d8e-1b2c3d4e5f60"
export const OWNER_EMAIL = "ana@acme.com"
const PASSWORD = "senha-forte-123"

/**
 * Ana, owner of Acme (logged in, every permission), with Bia (manager) and
 * Caio (disabled seller) on the team.
 *
 * @example const { auth, access } = ownerSession()
 */
export function ownerSession(
  permissions: string[] = ["roles.manage", "users.manage"]
) {
  const auth = new FakeAuthApi()
    .withAccount({ email: OWNER_EMAIL, password: PASSWORD, permissions })
    .loggedInAs(OWNER_EMAIL)
  const access = new FakeAccessApi(auth)
    .withUser({
      id: OWNER_ID,
      email: OWNER_EMAIL,
      display_name: "Ana Souza",
      roles: [roleId("owner")],
    })
    .withUser({
      id: "user-bia",
      email: "bia@acme.com",
      display_name: "Bia Lima",
      roles: [roleId("manager")],
    })
    .withUser({
      id: "user-caio",
      email: "caio@acme.com",
      display_name: "Caio Reis",
      roles: [roleId("seller")],
      status: "disabled",
    })
  return { auth, access }
}

/**
 * Opens the "⋮" menu named `menu` and picks `action`: an action sheet
 * button on phones, a dropdown item on desktop.
 *
 * @example await chooseAction(user, "phone", "Ações de Bia Lima", "Editar")
 */
export async function chooseAction(
  user: UserEvent,
  device: Device,
  menu: string,
  action: string
): Promise<void> {
  await user.click(await screen.findByRole("button", { name: menu }))
  const role = device === "phone" ? "button" : "menuitem"
  await user.click(await screen.findByRole(role, { name: action }))
}

/**
 * The names of the actions in the menu `menu` (closes nothing).
 *
 * @example expect(await actionNames(user, "desktop", "Ações de Ana Souza (você)")).toEqual(["Editar"])
 */
export async function actionNames(
  user: UserEvent,
  device: Device,
  menu: string
): Promise<string[]> {
  await user.click(await screen.findByRole("button", { name: menu }))
  if (device === "desktop") {
    const items = await screen.findAllByRole("menuitem")
    return items.map((item) => item.textContent ?? "")
  }
  const sheet = await screen.findByRole("dialog", { name: menu })
  return [...sheet.querySelectorAll("button")]
    .map((button) => button.textContent ?? "")
    .filter((name) => name !== "Cancelar" && name !== "")
}
