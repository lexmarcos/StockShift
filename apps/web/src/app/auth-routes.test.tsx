import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { FakeAuthApi } from "@/testing/fake-auth-api"
import { renderApp, type Device } from "@/testing/render-app"

const EMAIL = "ana@acme.com"
const PASSWORD = "senha-forte-123"

function apiWithAccount(): FakeAuthApi {
  return new FakeAuthApi().withAccount({ email: EMAIL, password: PASSWORD })
}

async function fillLogin(
  user: ReturnType<typeof renderApp>["user"],
  password = PASSWORD
) {
  await user.type(await screen.findByLabelText("E-mail"), EMAIL)
  await user.type(screen.getByLabelText("Senha"), password)
  await user.click(screen.getByRole("button", { name: "Entrar" }))
}

describe("route guard", () => {
  it("sends an anonymous visitor of a protected page to login", async () => {
    const { router } = renderApp("/")

    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
    expect(router.state.location.pathname).toBe("/entrar")
    expect(router.state.location.search).toBe("")
  })

  it("remembers the page and returns to it after login", async () => {
    const { router, user } = renderApp("/?aba=lotes", { api: apiWithAccount() })
    await screen.findByRole("heading", { name: "Entrar" })
    expect(router.state.location.search).toBe("?redirectTo=%2F%3Faba%3Dlotes")

    await fillLogin(user)

    expect(
      await screen.findByRole("heading", { name: "Acme Distribuidora" })
    ).toBeVisible()
    expect(router.state.location.pathname).toBe("/")
    expect(router.state.location.search).toBe("?aba=lotes")
  })

  it("ignores a redirect to another site", async () => {
    const { router, user } = renderApp("/entrar?redirectTo=//evil.test", {
      api: apiWithAccount(),
    })

    await fillLogin(user)

    await screen.findByRole("heading", { name: "Acme Distribuidora" })
    expect(router.state.location.pathname).toBe("/")
  })

  it.each(["/entrar", "/criar-conta"])(
    "sends a logged-in visitor of %s home",
    async (url) => {
      const { router } = renderApp(url, {
        api: apiWithAccount().loggedInAs(EMAIL),
      })

      expect(
        await screen.findByRole("heading", { name: "Acme Distribuidora" })
      ).toBeVisible()
      expect(router.state.location.pathname).toBe("/")
    }
  )

  it("sends a user with a pending password change to the password screen", async () => {
    const api = new FakeAuthApi()
      .withAccount({
        email: EMAIL,
        password: PASSWORD,
        must_change_password: true,
      })
      .loggedInAs(EMAIL)
    const { router } = renderApp("/", { api })

    expect(
      await screen.findByRole("heading", { name: "Crie uma senha sua" })
    ).toBeVisible()
    expect(router.state.location.pathname).toBe("/conta/senha")
  })

  it("offers a retry when the session can't be checked", async () => {
    const api = apiWithAccount()
      .loggedInAs(EMAIL)
      .failWith("me", { status: 500 })
    const { user } = renderApp("/", { api })

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "O servidor não conseguiu responder."
    )
    api.recover("me")
    await user.click(screen.getByRole("button", { name: "Tentar de novo" }))

    expect(
      await screen.findByRole("heading", { name: "Acme Distribuidora" })
    ).toBeVisible()
  })

  it("still shows the login form when the session check fails", async () => {
    renderApp("/entrar", { api: new FakeAuthApi().failWith("me", "network") })

    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
  })

  it("shows a loading state at once while the session is checked", async () => {
    const api = new FakeAuthApi()
    const release = api.hold("me")
    renderApp("/", { api })

    expect(await screen.findByRole("status")).toHaveTextContent("Carregando")
    release()
    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
  })
})

describe.each<Device>(["phone", "desktop"])("home on %s", (device) => {
  it("shows the company and the user", async () => {
    const api = apiWithAccount().loggedInAs(EMAIL)
    renderApp("/", { api, device })

    expect(
      await screen.findByRole("heading", { name: "Acme Distribuidora" })
    ).toBeVisible()
    expect(
      screen.getByText("Você entrou como Ana Souza (ana@acme.com).")
    ).toBeVisible()
  })

  // Logout lives in "Conta" since the app shell exists.
  it("logs out from Conta back to login", async () => {
    const api = apiWithAccount().loggedInAs(EMAIL)
    const { router, user } = renderApp("/conta", { api, device })

    await user.click(await screen.findByRole("button", { name: "Sair" }))

    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
    expect(router.state.location.pathname).toBe("/entrar")
    expect(api.requests.map(({ route }) => route)).toContain("logout")
  })
})

describe("logout failure", () => {
  it("stays on the page and says what happened", async () => {
    const api = apiWithAccount().loggedInAs(EMAIL).failWith("logout", "network")
    const { user, router } = renderApp("/conta", { api })

    await user.click(await screen.findByRole("button", { name: "Sair" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Sem conexão com o servidor."
    )
    expect(router.state.location.pathname).toBe("/conta")
  })

  it("treats an already-ended session as logged out", async () => {
    const api = apiWithAccount()
      .loggedInAs(EMAIL)
      .failWith("logout", { status: 401 })
    const { user } = renderApp("/conta", { api })

    await user.click(await screen.findByRole("button", { name: "Sair" }))

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Entrar" })).toBeVisible()
    )
  })
})

describe("unknown address", () => {
  it("says the page doesn't exist and links home", async () => {
    renderApp("/nao-existe")

    expect(
      await screen.findByRole("heading", { name: "Página não encontrada" })
    ).toBeVisible()
    expect(
      screen.getByRole("link", { name: "Ir para o início" })
    ).toHaveAttribute("href", "/")
  })
})
