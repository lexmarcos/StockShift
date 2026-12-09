import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import {
  actionNames,
  chooseAction,
  OWNER_ID,
  ownerSession,
} from "@/testing/access-fixtures"
import { roleId } from "@/testing/fake-access-api"
import { findToast } from "@/testing/find-toast"
import { renderApp, type Device } from "@/testing/render-app"

const DEVICES: Device[] = ["phone", "desktop"]

function openUsers(device: Device = "phone", session = ownerSession()) {
  return renderApp("/conta/usuarios", {
    api: session.auth,
    access: session.access,
    device,
  })
}

async function rowOf(name: string): Promise<HTMLElement> {
  const cell = await screen.findByText(name, { exact: false, selector: "p" })
  const row = cell.closest("li")
  if (!row) throw new Error(`no list row around "${name}"`)
  return row
}

function requestsTo(
  access: ReturnType<typeof ownerSession>["access"],
  route: string
) {
  return access.requests.filter((request) => request.route === route)
}

describe("users list", () => {
  it("shows each user with roles and a status in words", async () => {
    openUsers()

    const bia = await rowOf("Bia Lima")
    expect(within(bia).getByText("bia@acme.com")).toBeVisible()
    expect(within(bia).getByText("Gerente")).toBeVisible()
    expect(within(bia).getByText("Ativo")).toBeVisible()
    expect(
      within(await rowOf("Caio Reis")).getByText("Desativado")
    ).toBeVisible()
    expect(within(await rowOf("Ana Souza")).getByText("(você)")).toBeVisible()
  })

  it("shows placeholder rows at once while loading", async () => {
    const session = ownerSession()
    const release = session.access.hold("users")
    openUsers("phone", session)

    expect(await screen.findByText("Carregando usuários")).toBeInTheDocument()
    release()
    await rowOf("Bia Lima")
  })

  it("offers a retry when the list can't load", async () => {
    const session = ownerSession()
    session.access.failWith("users", "network")
    const app = openUsers("phone", session)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Sem conexão com o servidor."
    )
    session.access.recover("users")
    await app.user.click(screen.getByRole("button", { name: "Tentar de novo" }))
    await rowOf("Bia Lima")
  })
})

describe.each(DEVICES)("self-rules on %s", (device) => {
  it("offers only Editar on your own row", async () => {
    const app = openUsers(device)

    expect(await actionNames(app.user, device, "Ações de Ana Souza")).toEqual([
      "Editar",
    ])
  })

  it("offers every action on someone else's row", async () => {
    const app = openUsers(device)

    expect(await actionNames(app.user, device, "Ações de Bia Lima")).toEqual([
      "Editar",
      "Gerar nova senha",
      "Desativar acesso",
    ])
  })

  it("locks your own roles with the reason and sends only the name", async () => {
    const { access, auth } = ownerSession()
    const app = renderApp("/conta/usuarios", { api: auth, access, device })

    await chooseAction(app.user, device, "Ações de Ana Souza", "Editar")
    const dialog = await screen.findByRole("dialog", { name: "Editar usuário" })
    // Base UI checkboxes are spans: disabled shows as aria-disabled.
    expect(
      within(dialog).getByRole("checkbox", { name: "Dono" })
    ).toHaveAttribute("aria-disabled", "true")
    expect(
      within(dialog).getByText(/Você não pode mudar os próprios papéis\./)
    ).toBeVisible()
    const name = within(dialog).getByLabelText("Nome")
    await app.user.clear(name)
    await app.user.type(name, "Ana Lima")
    await app.user.click(
      within(dialog).getByRole("button", { name: "Salvar alterações" })
    )

    expect(await findToast("Alterações salvas")).toBeVisible()
    expect(requestsTo(access, "updateUser")).toEqual([
      { route: "updateUser", id: OWNER_ID, body: { display_name: "Ana Lima" } },
    ])
  })
})

describe.each(DEVICES)("creating a user on %s", (device) => {
  it("shows the temporary password once and forgets it on close", async () => {
    const session = ownerSession()
    const app = openUsers(device, session)

    await app.user.click(
      await screen.findByRole("button", { name: "Novo usuário" })
    )
    const dialog = await screen.findByRole("dialog", { name: "Novo usuário" })
    await app.user.type(
      within(dialog).getByLabelText("E-mail"),
      "davi@acme.com"
    )
    await app.user.type(within(dialog).getByLabelText("Nome"), "Davi Melo")
    await app.user.click(
      within(dialog).getByRole("checkbox", { name: /Vendedor/ })
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Criar usuário" })
    )

    const done = await screen.findByRole("dialog", { name: "Usuário criado" })
    const [password] = session.access.issuedPasswords
    if (!password) throw new Error("the fake issued no password")
    expect(within(done).getByText(password)).toBeVisible()
    expect(within(done).getByText(/Ela não aparece de novo\./)).toBeVisible()
    expect(requestsTo(session.access, "createUser")[0]?.body).toEqual({
      email: "davi@acme.com",
      display_name: "Davi Melo",
      role_ids: [roleId("seller")],
    })
    await app.user.click(within(done).getByRole("button", { name: "Concluir" }))

    await waitFor(() =>
      expect(screen.queryByText(password)).not.toBeInTheDocument()
    )
    // Not kept by TanStack Query either: the finished mutation is dropped.
    await waitFor(() =>
      expect(
        JSON.stringify(
          app.queryClient
            .getMutationCache()
            .getAll()
            .map((m) => m.state.data)
        )
      ).not.toContain(password)
    )
    await rowOf("Davi Melo")
    await app.user.click(screen.getByRole("button", { name: "Novo usuário" }))
    expect(
      await screen.findByRole("dialog", { name: "Novo usuário" })
    ).toBeVisible()
    expect(screen.queryByText(password)).not.toBeInTheDocument()
  })
})

describe("creating a user", () => {
  it("never shows the temporary password in a toast", async () => {
    const session = ownerSession()
    const app = openUsers("phone", session)

    await app.user.click(
      await screen.findByRole("button", { name: "Novo usuário" })
    )
    await app.user.type(await screen.findByLabelText("E-mail"), "davi@acme.com")
    await app.user.type(screen.getByLabelText("Nome"), "Davi Melo")
    await app.user.click(screen.getByRole("button", { name: "Criar usuário" }))
    await screen.findByRole("dialog", { name: "Usuário criado" })

    const toasts = document.querySelectorAll("[data-slot=toast]")
    toasts.forEach((toast) =>
      expect(toast.textContent).not.toContain(session.access.issuedPasswords[0])
    )
  })

  it("copies the password and says so", async () => {
    const app = openUsers()
    await app.user.click(
      await screen.findByRole("button", { name: "Novo usuário" })
    )
    await app.user.type(await screen.findByLabelText("E-mail"), "davi@acme.com")
    await app.user.type(screen.getByLabelText("Nome"), "Davi Melo")
    await app.user.click(screen.getByRole("button", { name: "Criar usuário" }))

    await app.user.click(
      await screen.findByRole("button", { name: "Copiar senha" })
    )

    expect(
      await screen.findByRole("button", { name: "Senha copiada" })
    ).toBeVisible()
    expect(await navigator.clipboard.readText()).toBe("tmp1-abcd-efgh-jkmn")
  })

  it("marks an e-mail that already has an account at its field", async () => {
    const app = openUsers()
    await app.user.click(
      await screen.findByRole("button", { name: "Novo usuário" })
    )
    await app.user.type(await screen.findByLabelText("E-mail"), "bia@acme.com")
    await app.user.type(screen.getByLabelText("Nome"), "Outra Bia")
    await app.user.click(screen.getByRole("button", { name: "Criar usuário" }))

    expect(
      await screen.findByText("Este e-mail já tem conta. Use outro.")
    ).toBeVisible()
    expect(screen.getByLabelText("E-mail")).toHaveFocus()
  })

  it("marks a name the API rejects at its field", async () => {
    const session = ownerSession()
    session.access.failWith("createUser", {
      status: 422,
      detail: 'display_name "x" is invalid: control characters',
    })
    const app = openUsers("phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Novo usuário" })
    )
    await app.user.type(await screen.findByLabelText("E-mail"), "davi@acme.com")
    await app.user.type(screen.getByLabelText("Nome"), "Davi")
    await app.user.click(screen.getByRole("button", { name: "Criar usuário" }))

    expect(
      await screen.findByText(
        "Nome inválido. Use até 100 caracteres, em uma linha."
      )
    ).toBeVisible()
    expect(screen.getByLabelText("Nome")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
  })

  it("says it when granting a role beyond your own permissions", async () => {
    const session = ownerSession()
    session.access.failWith("createUser", {
      status: 403,
      detail: "role 0b7d… carries permissions you do not hold",
    })
    const app = openUsers("phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Novo usuário" })
    )
    await app.user.type(await screen.findByLabelText("E-mail"), "davi@acme.com")
    await app.user.type(screen.getByLabelText("Nome"), "Davi")
    await app.user.click(screen.getByRole("button", { name: "Criar usuário" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Você não pode conceder permissões que não tem."
    )
  })
})

describe("editing a user", () => {
  it("sends only the roles when only the roles changed", async () => {
    const { auth, access } = ownerSession()
    const app = renderApp("/conta/usuarios", { api: auth, access })

    await chooseAction(app.user, "phone", "Ações de Bia Lima", "Editar")
    const dialog = await screen.findByRole("dialog", { name: "Editar usuário" })
    await app.user.click(
      within(dialog).getByRole("checkbox", { name: /Vendedor/ })
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Salvar alterações" })
    )

    expect(await findToast("Alterações salvas")).toBeVisible()
    expect(requestsTo(access, "updateUser")[0]?.body).toEqual({
      role_ids: [roleId("manager"), roleId("seller")],
    })
    expect(
      within(await rowOf("Bia Lima")).getByText("Gerente, Vendedor")
    ).toBeVisible()
  })

  it("closes without a request when nothing changed", async () => {
    const { auth, access } = ownerSession()
    const app = renderApp("/conta/usuarios", { api: auth, access })

    await chooseAction(app.user, "phone", "Ações de Bia Lima", "Editar")
    await app.user.click(
      await screen.findByRole("button", { name: "Salvar alterações" })
    )

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Editar usuário" })
      ).not.toBeInTheDocument()
    )
    expect(requestsTo(access, "updateUser")).toEqual([])
  })

  it("keeps the last active owner", async () => {
    const { auth, access } = ownerSession()
    access.failWith("updateUser", {
      status: 409,
      detail: "company 0b7d must keep at least one active owner",
    })
    const app = renderApp("/conta/usuarios", { api: auth, access })

    await chooseAction(app.user, "phone", "Ações de Bia Lima", "Editar")
    await app.user.click(await screen.findByRole("checkbox", { name: /Dono/ }))
    await app.user.click(
      screen.getByRole("button", { name: "Salvar alterações" })
    )

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A empresa precisa de pelo menos um Dono ativo."
    )
  })
})

describe.each(DEVICES)("disabling and enabling on %s", (device) => {
  it("disables without asking and undoes from the toast", async () => {
    const { auth, access } = ownerSession()
    const app = renderApp("/conta/usuarios", { api: auth, access, device })

    await chooseAction(
      app.user,
      device,
      "Ações de Bia Lima",
      "Desativar acesso"
    )

    expect(await findToast("Acesso de Bia Lima desativado")).toBeVisible()
    await waitFor(async () =>
      expect(
        within(await rowOf("Bia Lima")).getByText("Desativado")
      ).toBeVisible()
    )
    await app.user.click(screen.getByRole("button", { name: "Desfazer" }))

    expect(await findToast("Acesso de Bia Lima reativado")).toBeVisible()
    await waitFor(async () =>
      expect(within(await rowOf("Bia Lima")).getByText("Ativo")).toBeVisible()
    )
    expect(access.requests.map((request) => request.route)).toEqual(
      expect.arrayContaining(["disableUser", "enableUser"])
    )
    expect(access.user("user-bia").status).toBe("active")
  })

  it("enables a disabled user, with undo too", async () => {
    const { auth, access } = ownerSession()
    const app = renderApp("/conta/usuarios", { api: auth, access, device })

    await chooseAction(
      app.user,
      device,
      "Ações de Caio Reis",
      "Reativar acesso"
    )

    expect(await findToast("Acesso de Caio Reis reativado")).toBeVisible()
    expect(access.user("user-caio").status).toBe("active")
    await app.user.click(screen.getByRole("button", { name: "Desfazer" }))
    await waitFor(() =>
      expect(access.user("user-caio").status).toBe("disabled")
    )
  })
})

describe("disabling errors", () => {
  it("keeps the last active owner", async () => {
    const session = ownerSession()
    session.access.failWith("disableUser", {
      status: 409,
      detail: "company 0b7d must keep at least one active owner",
    })
    const app = openUsers("phone", session)

    await chooseAction(
      app.user,
      "phone",
      "Ações de Bia Lima",
      "Desativar acesso"
    )

    expect(
      await findToast("A empresa precisa de pelo menos um Dono ativo.")
    ).toBeVisible()
  })

  it("says the user may have been removed on 404", async () => {
    const session = ownerSession()
    session.access.failWith("disableUser", {
      status: 404,
      detail: "user x not found",
    })
    const app = openUsers("phone", session)

    await chooseAction(
      app.user,
      "phone",
      "Ações de Bia Lima",
      "Desativar acesso"
    )

    expect(
      await findToast("Não encontrado (pode ter sido removido).")
    ).toBeVisible()
  })
})

describe.each(DEVICES)("new temporary password on %s", (device) => {
  it("asks first, then shows the new password once", async () => {
    const { auth, access } = ownerSession()
    const app = renderApp("/conta/usuarios", { api: auth, access, device })

    await chooseAction(
      app.user,
      device,
      "Ações de Bia Lima",
      "Gerar nova senha"
    )
    const confirm = await screen.findByRole("dialog", {
      name: "Gerar nova senha para Bia Lima?",
    })
    expect(requestsTo(access, "resetPassword")).toEqual([])
    await app.user.click(
      within(confirm).getByRole("button", { name: "Gerar nova senha" })
    )

    const done = await screen.findByRole("dialog", {
      name: "Nova senha gerada",
    })
    expect(within(done).getByText("tmp1-abcd-efgh-jkmn")).toBeVisible()
    await app.user.click(within(done).getByRole("button", { name: "Concluir" }))
    await waitFor(() =>
      expect(screen.queryByText("tmp1-abcd-efgh-jkmn")).not.toBeInTheDocument()
    )
    expect(
      within(await rowOf("Bia Lima")).getByText("Senha temporária")
    ).toBeVisible()
  })
})

describe("new temporary password", () => {
  it("cancels without a request", async () => {
    const { auth, access } = ownerSession()
    const app = renderApp("/conta/usuarios", { api: auth, access })

    await chooseAction(
      app.user,
      "phone",
      "Ações de Bia Lima",
      "Gerar nova senha"
    )
    await app.user.click(
      await screen.findByRole("button", { name: "Cancelar" })
    )

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(requestsTo(access, "resetPassword")).toEqual([])
  })

  it("explains a refusal for a target with more permissions", async () => {
    const { auth, access } = ownerSession()
    access.failWith("resetPassword", {
      status: 403,
      detail: "user 1 holds permissions you do not hold",
    })
    const app = renderApp("/conta/usuarios", { api: auth, access })

    await chooseAction(
      app.user,
      "phone",
      "Ações de Bia Lima",
      "Gerar nova senha"
    )
    await app.user.click(
      await screen.findByRole("button", { name: "Gerar nova senha" })
    )

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Esta pessoa tem permissões que você não tem."
    )
  })

  it("covers a 403 it has no words for with a generic message", async () => {
    const { auth, access } = ownerSession()
    access.failWith("resetPassword", {
      status: 403,
      detail: "target must hold fewer permissions",
    })
    const app = renderApp("/conta/usuarios", { api: auth, access })

    await chooseAction(
      app.user,
      "phone",
      "Ações de Bia Lima",
      "Gerar nova senha"
    )
    await app.user.click(
      await screen.findByRole("button", { name: "Gerar nova senha" })
    )

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Você não tem permissão para fazer isso."
    )
  })
})
