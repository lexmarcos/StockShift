import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import {
  actionNames,
  chooseAction,
  ownerSession,
} from "@/testing/access-fixtures"
import { findToast } from "@/testing/find-toast"
import { renderApp, type Device } from "@/testing/render-app"

const DEVICES: Device[] = ["phone", "desktop"]

function openRoles(device: Device = "phone", session = ownerSession()) {
  const app = renderApp("/conta/papeis", {
    api: session.auth,
    access: session.access,
    device,
  })
  return { ...app, access: session.access }
}

/** The row whose first line is the role's name (plus " · Padrão"). */
async function rowOf(name: string): Promise<HTMLElement> {
  const cell = await screen.findByText(
    (_, element) =>
      element?.tagName === "P" && element.firstChild?.textContent === name,
    {}
  )
  const row = cell.closest("li")
  if (!row) throw new Error(`no list row around "${name}"`)
  return row
}

function withCustomRole(holder = false) {
  const session = ownerSession()
  session.access.withRole({ id: "role-conf", name: "Conferente" })
  if (holder) {
    session.access.withUser({
      id: "user-davi",
      email: "davi@acme.com",
      display_name: "Davi",
      roles: ["role-conf"],
    })
  }
  return session
}

describe("roles list", () => {
  it("shows what each role allows, in words, and who holds it", async () => {
    openRoles()

    const owner = await rowOf("Dono")
    expect(
      within(owner).getByText("Dono tem todas as permissões")
    ).toBeVisible()
    expect(within(owner).getByText("1 usuário")).toBeVisible()
    const manager = await rowOf("Gerente")
    expect(within(manager).getByText("Gerenciar usuários")).toBeVisible()
    expect(within(manager).getByText(/Padrão/)).toBeVisible()
    expect(
      within(await rowOf("Operador de estoque")).getByText("Nenhuma permissão")
    ).toBeVisible()
  })

  it("leaves the owner role read-only: no actions", async () => {
    openRoles()

    await rowOf("Dono")
    expect(
      screen.queryByRole("button", { name: "Ações do papel Dono" })
    ).not.toBeInTheDocument()
  })
})

describe.each(DEVICES)("role actions on %s", (device) => {
  it("never offers to delete a default role", async () => {
    const app = openRoles(device)

    expect(
      await actionNames(app.user, device, "Ações do papel Gerente")
    ).toEqual(["Editar"])
  })

  it("offers edit and delete on a custom role", async () => {
    const app = openRoles(device, withCustomRole())

    expect(
      await actionNames(app.user, device, "Ações do papel Conferente")
    ).toEqual(["Editar", "Apagar"])
  })

  it("creates a role with permissions picked by name", async () => {
    const app = openRoles(device)

    await app.user.click(
      await screen.findByRole("button", { name: "Novo papel" })
    )
    const dialog = await screen.findByRole("dialog", { name: "Novo papel" })
    await app.user.type(within(dialog).getByLabelText("Nome"), "Conferente")
    await app.user.click(
      await within(dialog).findByRole("checkbox", {
        name: "Gerenciar usuários",
      })
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Criar papel" })
    )

    expect(await findToast("Papel criado")).toBeVisible()
    expect(app.access.roleNamed("Conferente")?.permissions).toEqual([
      "users.manage",
    ])
    expect(
      within(await rowOf("Conferente")).getByText("Gerenciar usuários")
    ).toBeVisible()
  })

  it("deletes a custom role after confirming", async () => {
    const app = openRoles(device, withCustomRole())

    await chooseAction(app.user, device, "Ações do papel Conferente", "Apagar")
    const confirm = await screen.findByRole("dialog", {
      name: "Apagar o papel Conferente?",
    })
    expect(
      within(confirm).getByText("Esta ação não pode ser desfeita.")
    ).toBeVisible()
    await app.user.click(
      within(confirm).getByRole("button", { name: "Apagar papel" })
    )

    expect(await findToast("Papel apagado")).toBeVisible()
    await waitFor(() =>
      expect(screen.queryByText("Conferente")).not.toBeInTheDocument()
    )
  })
})

describe("editing a role", () => {
  it("sends only the permissions when only they changed, and reloads your own", async () => {
    const app = openRoles("phone", withCustomRole())
    const meCallsBefore = app.api.requests.filter(
      (r) => r.route === "me"
    ).length

    await chooseAction(app.user, "phone", "Ações do papel Conferente", "Editar")
    const dialog = await screen.findByRole("dialog", { name: "Editar papel" })
    await app.user.click(
      await within(dialog).findByRole("checkbox", { name: "Gerenciar papéis" })
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Salvar alterações" })
    )

    expect(await findToast("Alterações salvas")).toBeVisible()
    expect(
      app.access.requests.find((r) => r.route === "updateRole")?.body
    ).toEqual({ permissions: ["roles.manage"] })
    await waitFor(() =>
      expect(
        app.api.requests.filter((r) => r.route === "me").length
      ).toBeGreaterThan(meCallsBefore)
    )
  })

  it("marks a taken name at its field", async () => {
    const app = openRoles("phone", withCustomRole())

    await chooseAction(app.user, "phone", "Ações do papel Conferente", "Editar")
    const name = await screen.findByLabelText("Nome")
    await app.user.clear(name)
    await app.user.type(name, "Gerente")
    await app.user.click(
      screen.getByRole("button", { name: "Salvar alterações" })
    )

    expect(
      await screen.findByText(
        "Já existe um papel com este nome. Escolha outro."
      )
    ).toBeVisible()
    expect(screen.getByLabelText("Nome")).toHaveFocus()
  })

  it("says it when adding a permission you don't hold", async () => {
    const session = withCustomRole()
    session.access.failWith("updateRole", {
      status: 403,
      detail: "you do not hold permission roles.manage",
    })
    const app = openRoles("phone", session)

    await chooseAction(app.user, "phone", "Ações do papel Conferente", "Editar")
    await app.user.click(
      await screen.findByRole("checkbox", { name: "Gerenciar papéis" })
    )
    await app.user.click(
      screen.getByRole("button", { name: "Salvar alterações" })
    )

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Você não pode conceder permissões que não tem."
    )
  })
})

describe("deleting a role", () => {
  it("explains up front that a role someone holds can't be deleted", async () => {
    const app = openRoles("phone", withCustomRole(true))

    await chooseAction(app.user, "phone", "Ações do papel Conferente", "Apagar")
    const dialog = await screen.findByRole("dialog", {
      name: "Apagar o papel Conferente?",
    })

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Este papel está atribuído a usuários. Remova-o deles antes de apagar."
    )
    expect(
      within(dialog).queryByRole("button", { name: "Apagar papel" })
    ).not.toBeInTheDocument()
  })

  it("says the role is in use when the count was stale (409)", async () => {
    const session = withCustomRole()
    session.access.failWith("deleteRole", {
      status: 409,
      detail: "role role-conf is assigned to users; unassign it first",
    })
    const app = openRoles("phone", session)

    await chooseAction(app.user, "phone", "Ações do papel Conferente", "Apagar")
    await app.user.click(
      await screen.findByRole("button", { name: "Apagar papel" })
    )

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Este papel está atribuído a usuários. Remova-o deles antes de apagar."
    )
  })

  it("cancels without a request", async () => {
    const app = openRoles("phone", withCustomRole())

    await chooseAction(app.user, "phone", "Ações do papel Conferente", "Apagar")
    await app.user.click(
      await screen.findByRole("button", { name: "Cancelar" })
    )

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(app.access.requests.filter((r) => r.route === "deleteRole")).toEqual(
      []
    )
  })
})
