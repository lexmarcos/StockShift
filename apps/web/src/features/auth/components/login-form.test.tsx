import { screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { FakeAuthApi, type AuthFailure } from "@/testing/fake-auth-api"
import { renderApp, type Device } from "@/testing/render-app"

const EMAIL = "ana@acme.com"
const PASSWORD = "senha-forte-123"

function apiWithAccount(): FakeAuthApi {
  return new FakeAuthApi().withAccount({ email: EMAIL, password: PASSWORD })
}

async function openLogin(api: FakeAuthApi, device: Device = "phone") {
  const app = renderApp("/entrar", { api, device })
  await screen.findByRole("heading", { name: "Entrar" })
  return app
}

async function submit(
  app: Awaited<ReturnType<typeof openLogin>>,
  password = PASSWORD
) {
  await app.user.type(screen.getByLabelText("E-mail"), EMAIL)
  await app.user.type(screen.getByLabelText("Senha"), password)
  await app.user.click(screen.getByRole("button", { name: "Entrar" }))
}

describe.each<Device>(["phone", "desktop"])("login on %s", (device) => {
  it("logs in and lands on the home", async () => {
    const app = await openLogin(apiWithAccount(), device)

    await submit(app)

    expect(
      await screen.findByRole("heading", { name: "Acme Distribuidora" })
    ).toBeVisible()
    expect(app.api.requests[1]).toEqual({
      route: "login",
      body: { email: EMAIL, password: PASSWORD },
    })
  })

  it("gives the fields the autocomplete hints password managers need", async () => {
    await openLogin(new FakeAuthApi(), device)

    const email = screen.getByLabelText("E-mail")
    expect(email).toHaveAttribute("type", "email")
    expect(email).toHaveAttribute("autocomplete", "username")
    expect(screen.getByLabelText("Senha")).toHaveAttribute(
      "autocomplete",
      "current-password"
    )
  })
})

describe("login errors", () => {
  it.each<[string, AuthFailure, string]>([
    ["wrong password", { status: 401 }, "E-mail ou senha incorretos."],
    [
      "too many attempts",
      { status: 429, headers: { "Retry-After": "900" } },
      "Muitas tentativas. Tente de novo em 15 minutos.",
    ],
    [
      "busy server",
      { status: 503 },
      "Servidor ocupado. Tente de novo em instantes.",
    ],
    [
      "no network",
      "network",
      "Sem conexão com o servidor. Confira a internet e tente de novo.",
    ],
  ])(
    "explains a %s in pt-BR next to the button",
    async (_case, failure, message) => {
      const app = await openLogin(apiWithAccount().failWith("login", failure))

      await submit(app)

      expect(await screen.findByRole("alert")).toHaveTextContent(message)
      expect(app.router.state.location.pathname).toBe("/entrar")
    }
  )

  it("answers a real wrong password with the same message as the API's 401", async () => {
    const app = await openLogin(apiWithAccount())

    await submit(app, "senha-errada-000")

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "E-mail ou senha incorretos."
    )
  })

  it("says so when the browser drops the session cookie", async () => {
    const app = await openLogin(apiWithAccount().dropSessions())

    await submit(app)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Permita cookies para este site"
    )
  })

  it("never shows the API's English detail", async () => {
    const api = apiWithAccount().failWith("login", {
      status: 503,
      detail: "password hashing busy",
    })
    const app = await openLogin(api)

    await submit(app)

    expect(await screen.findByRole("alert")).not.toHaveTextContent("hashing")
  })
})

describe("login form behaviour", () => {
  it("validates a field after leaving it, not before", async () => {
    const app = await openLogin(new FakeAuthApi())
    const email = screen.getByLabelText("E-mail")

    await app.user.type(email, "ana")
    expect(screen.queryByText(/E-mail inválido/)).toBeNull()
    await app.user.tab()

    expect(
      await screen.findByText(
        "E-mail inválido. Use o formato nome@empresa.com.br."
      )
    ).toBeVisible()
    expect(email).toHaveAttribute("aria-invalid", "true")
  })

  it("asks for both fields without calling the API", async () => {
    const app = await openLogin(new FakeAuthApi())

    await app.user.click(screen.getByRole("button", { name: "Entrar" }))

    expect(await screen.findByText("Informe o e-mail.")).toBeVisible()
    expect(screen.getByText("Informe a senha.")).toBeVisible()
    expect(app.api.requests.map(({ route }) => route)).toEqual(["me"])
  })

  it("shows the pending state on the button and blocks a second press", async () => {
    const api = apiWithAccount()
    const app = await openLogin(api)
    const release = api.hold("login")

    await submit(app)

    const button = await screen.findByRole("button", { name: /Entrando/ })
    expect(button).toBeDisabled()
    release()
    expect(
      await screen.findByRole("heading", { name: "Acme Distribuidora" })
    ).toBeVisible()
  })

  it("shows and hides the password with a labelled icon button", async () => {
    const app = await openLogin(new FakeAuthApi())
    const password = screen.getByLabelText("Senha")
    await app.user.type(password, "segredo")

    await app.user.click(screen.getByRole("button", { name: "Mostrar senha" }))
    expect(password).toHaveAttribute("type", "text")
    await app.user.click(screen.getByRole("button", { name: "Ocultar senha" }))

    expect(password).toHaveAttribute("type", "password")
    expect(password).toHaveValue("segredo")
  })

  it("links to signup, keeping where the person was going", async () => {
    renderApp("/entrar?redirectTo=%2F%3Faba%3Dlotes")

    const link = await screen.findByRole("link", { name: "Criar conta" })

    expect(link).toHaveAttribute(
      "href",
      "/criar-conta?redirectTo=%2F%3Faba%3Dlotes"
    )
    expect(
      within(link.parentElement ?? document.body).getByText(
        "Ainda não tem conta?"
      )
    ).toBeVisible()
  })
})
