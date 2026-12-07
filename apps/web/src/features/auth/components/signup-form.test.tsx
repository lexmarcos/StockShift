import { screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { FakeAuthApi, type AuthFailure } from "@/testing/fake-auth-api"
import { renderApp, type Device } from "@/testing/render-app"

const INPUT = {
  company_name: "Acme Distribuidora",
  display_name: "Ana Souza",
  email: "ana@acme.com",
  password: "senha-forte-123",
}

async function openSignup(
  api: FakeAuthApi = new FakeAuthApi(),
  device: Device = "phone"
) {
  const app = renderApp("/criar-conta", { api, device })
  await screen.findByRole("heading", { name: "Criar conta" })
  return app
}

async function fillAndSubmit(app: Awaited<ReturnType<typeof openSignup>>) {
  await app.user.type(
    screen.getByLabelText("Nome da empresa"),
    INPUT.company_name
  )
  await app.user.type(screen.getByLabelText("Seu nome"), INPUT.display_name)
  await app.user.type(screen.getByLabelText("E-mail"), INPUT.email)
  await app.user.type(screen.getByLabelText("Senha"), INPUT.password)
  await app.user.click(screen.getByRole("button", { name: "Criar conta" }))
}

describe.each<Device>(["phone", "desktop"])("signup on %s", (device) => {
  it("creates the company, logs in and lands on the home", async () => {
    const app = await openSignup(new FakeAuthApi(), device)

    await fillAndSubmit(app)

    expect(
      await screen.findByRole("heading", { name: "Acme Distribuidora" })
    ).toBeVisible()
    expect(
      app.api.requests.find(({ route }) => route === "signup")?.body
    ).toEqual(INPUT)
  })
})

describe("signup form", () => {
  it("shows the password rule before submitting", async () => {
    await openSignup()

    const password = screen.getByLabelText("Senha")

    expect(password).toHaveAttribute("autocomplete", "new-password")
    expect(password).toHaveAccessibleDescription(
      "Use pelo menos 10 caracteres."
    )
  })

  it("says how short the password is after leaving the field", async () => {
    const app = await openSignup()

    await app.user.type(screen.getByLabelText("Senha"), "curta")
    await app.user.tab()

    expect(
      await screen.findByText(
        "A senha precisa de pelo menos 10 caracteres (tem 5)."
      )
    ).toBeVisible()
  })

  it("trims names and e-mail before sending", async () => {
    const app = await openSignup()

    await app.user.type(
      screen.getByLabelText("Nome da empresa"),
      "  Acme Distribuidora "
    )
    await app.user.type(screen.getByLabelText("Seu nome"), " Ana Souza")
    await app.user.type(screen.getByLabelText("E-mail"), " ana@acme.com ")
    await app.user.type(screen.getByLabelText("Senha"), INPUT.password)
    await app.user.click(screen.getByRole("button", { name: "Criar conta" }))

    await screen.findByRole("heading", { name: "Acme Distribuidora" })
    expect(
      app.api.requests.find(({ route }) => route === "signup")?.body
    ).toEqual(INPUT)
  })

  it("links a taken e-mail to login with the e-mail filled in", async () => {
    const api = new FakeAuthApi().withAccount({
      email: INPUT.email,
      password: "outra-senha-999",
    })
    const app = await openSignup(api)

    await fillAndSubmit(app)

    expect(await screen.findByText("Este e-mail já tem conta.")).toBeVisible()
    expect(screen.getByLabelText("E-mail")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    await app.user.click(
      screen.getByRole("link", { name: "Entrar com este e-mail" })
    )

    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
    expect(screen.getByLabelText("E-mail")).toHaveValue(INPUT.email)
    expect(screen.getByLabelText("Senha")).toHaveValue("")
  })

  it.each([
    [
      'email "ana@" is invalid: expected exactly one @',
      "E-mail",
      "E-mail inválido.",
    ],
    [
      "password has 9 characters, expected at least 10",
      "Senha",
      "A senha precisa ter de 10 a 128 caracteres.",
    ],
    [
      'company_name "" is invalid: must not be blank',
      "Nome da empresa",
      "Nome da empresa inválido.",
    ],
  ])("shows a 422 (%s) at its field", async (detail, label, message) => {
    const api = new FakeAuthApi().failWith("signup", { status: 422, detail })
    const app = await openSignup(api)

    await fillAndSubmit(app)

    expect(await screen.findByText(new RegExp(message))).toBeVisible()
    expect(screen.getByLabelText(label)).toHaveAttribute("aria-invalid", "true")
    expect(screen.queryByRole("alert", { name: /Confira/ })).toBeNull()
  })

  it.each<[string, AuthFailure, string]>([
    [
      "unexplained 422",
      { status: 422, detail: "could not read the request body" },
      "Alguns dados não foram aceitos.",
    ],
    [
      "busy server",
      { status: 503 },
      "Servidor ocupado. Tente de novo em instantes.",
    ],
    ["no network", "network", "Sem conexão com o servidor."],
  ])("explains a %s above the button", async (_case, failure, message) => {
    const app = await openSignup(new FakeAuthApi().failWith("signup", failure))

    await fillAndSubmit(app)

    expect(await screen.findByRole("alert")).toHaveTextContent(message)
  })

  it("shows the pending state on the button", async () => {
    const api = new FakeAuthApi()
    const app = await openSignup(api)
    const release = api.hold("signup")

    await fillAndSubmit(app)

    expect(
      await screen.findByRole("button", { name: /Criando conta/ })
    ).toBeDisabled()
    release()
    expect(
      await screen.findByRole("heading", { name: "Acme Distribuidora" })
    ).toBeVisible()
  })

  it("links back to login", async () => {
    await openSignup()

    expect(screen.getByRole("link", { name: "Entrar" })).toHaveAttribute(
      "href",
      "/entrar"
    )
  })
})
