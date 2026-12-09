import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { chooseAction, ownerSession } from "@/testing/access-fixtures"
import { renderApp, type Device } from "@/testing/render-app"

// Irreversible actions ask first, and the safe choice is the one with focus:
// Enter right after opening must never destroy anything.
describe.each<Device>(["phone", "desktop"])("confirmations on %s", (device) => {
  it("focuses Cancelar before a new temporary password", async () => {
    const { auth, access } = ownerSession()
    const app = renderApp("/conta/usuarios", { api: auth, access, device })

    await chooseAction(
      app.user,
      device,
      "Ações de Bia Lima",
      "Gerar nova senha"
    )

    const dialog = await screen.findByRole("dialog", {
      name: "Gerar nova senha para Bia Lima?",
    })
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Cancelar" })
      ).toHaveFocus()
    )
  })

  it("focuses Cancelar before deleting a role", async () => {
    const session = ownerSession()
    session.access.withRole({ id: "role-conf", name: "Conferente" })
    const app = renderApp("/conta/papeis", {
      ...session,
      api: session.auth,
      device,
    })

    await chooseAction(app.user, device, "Ações do papel Conferente", "Apagar")

    const dialog = await screen.findByRole("dialog", {
      name: "Apagar o papel Conferente?",
    })
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Cancelar" })
      ).toHaveFocus()
    )
  })
})

it("refreshes the roles after a 409, so the count shows who holds it", async () => {
  const session = ownerSession()
  session.access
    .withRole({ id: "role-conf", name: "Conferente" })
    .failWith("deleteRole", {
      status: 409,
      detail: "role role-conf is assigned to users; unassign it first",
    })
  const app = renderApp("/conta/papeis", {
    api: session.auth,
    access: session.access,
  })
  const listCalls = () =>
    session.access.requests.filter((r) => r.route === "roles").length

  await chooseAction(app.user, "phone", "Ações do papel Conferente", "Apagar")
  const before = listCalls()
  await app.user.click(
    await screen.findByRole("button", { name: "Apagar papel" })
  )

  await screen.findByRole("alert")
  await waitFor(() => expect(listCalls()).toBeGreaterThan(before))
})
