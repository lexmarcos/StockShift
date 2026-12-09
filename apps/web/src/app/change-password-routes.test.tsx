import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { FakeAuthApi, type AuthFailure } from "@/testing/fake-auth-api"
import { findToast } from "@/testing/find-toast"
import { renderApp, type Device } from "@/testing/render-app"

const EMAIL = "ana@acme.com"
const TEMPORARY = "temporaria-123"
const NEW_PASSWORD = "minha-senha-nova"
const SESSION_ENDED = "Sua sessão terminou. Entre de novo."

function apiWith(mustChange: boolean): FakeAuthApi {
  return new FakeAuthApi()
    .withAccount({
      email: EMAIL,
      password: TEMPORARY,
      must_change_password: mustChange,
    })
    .loggedInAs(EMAIL)
}

type App = ReturnType<typeof renderApp>

async function fillAndSubmit(
  { user }: App,
  current = TEMPORARY,
  next = NEW_PASSWORD
) {
  await user.type(await screen.findByLabelText("Senha atual"), current)
  await user.type(screen.getByLabelText("Nova senha"), next)
  await user.click(screen.getByRole("button", { name: "Alterar senha" }))
}

function passwordRequests(api: FakeAuthApi) {
  return api.requests.filter(({ route }) => route === "password")
}

describe.each<Device>(["phone", "desktop"])(
  "forced password change on %s",
  (device) => {
    it("holds every page until the change, then returns to it", async () => {
      const app = renderApp("/?aba=lotes", { api: apiWith(true), device })

      expect(
        await screen.findByRole("heading", { name: "Crie uma senha sua" })
      ).toBeVisible()
      expect(
        screen.getByText(/Crie uma senha sua para continuar\./)
      ).toBeVisible()
      expect(app.router.state.location.search).toBe(
        "?redirectTo=%2F%3Faba%3Dlotes"
      )
      await fillAndSubmit(app)

      expect(
        await screen.findByRole("heading", { name: "Acme Distribuidora" })
      ).toBeVisible()
      expect(app.router.state.location.pathname).toBe("/")
      expect(app.router.state.location.search).toBe("?aba=lotes")
      expect(await findToast("Senha alterada")).toBeVisible()
      expect(passwordRequests(app.api)).toEqual([
        {
          route: "password",
          body: { current_password: TEMPORARY, new_password: NEW_PASSWORD },
        },
      ])
    })

    it("keeps logout available and offers no way around", async () => {
      const app = renderApp("/", { api: apiWith(true), device })
      await screen.findByRole("heading", { name: "Crie uma senha sua" })

      expect(
        screen.queryByRole("link", { name: "Cancelar" })
      ).not.toBeInTheDocument()
      await app.user.click(screen.getByRole("button", { name: "Sair" }))

      expect(
        await screen.findByRole("heading", { name: "Entrar" })
      ).toBeVisible()
      expect(passwordRequests(app.api)).toEqual([])
    })
  }
)

it("brings a user typing another address back to the password screen", async () => {
  const app = renderApp("/conta/senha", { api: apiWith(true) })
  await screen.findByRole("heading", { name: "Crie uma senha sua" })

  await app.router.navigate("/")

  await waitFor(() =>
    expect(app.router.state.location.pathname).toBe("/conta/senha")
  )
  expect(app.router.state.location.search).toBe("")
})

it("never leaves the app after the change, whatever redirectTo says", async () => {
  const app = renderApp("/conta/senha?redirectTo=//evil.test", {
    api: apiWith(false),
  })

  await fillAndSubmit(app)

  await screen.findByRole("heading", { name: "Acme Distribuidora" })
  expect(app.router.state.location.pathname).toBe("/")
})

describe.each<Device>(["phone", "desktop"])(
  "voluntary password change on %s",
  (device) => {
    it("goes from Conta to the screen and back with a toast", async () => {
      const app = renderApp("/conta", { api: apiWith(false), device })

      await app.user.click(
        await screen.findByRole("link", { name: "Alterar senha" })
      )
      expect(
        await screen.findByRole("heading", { name: "Alterar senha" })
      ).toBeVisible()
      // The voluntary change is a focused task: no tabs or sidebar around it.
      expect(
        screen.queryByRole("navigation", { name: "Seções" })
      ).not.toBeInTheDocument()
      await fillAndSubmit(app)

      expect(
        await screen.findByRole("heading", { name: "Conta" })
      ).toBeVisible()
      expect(app.router.state.location.pathname).toBe("/conta")
      expect(await findToast("Senha alterada")).toBeVisible()
    })

    it("cancels back without changing anything", async () => {
      const app = renderApp("/conta/senha", { api: apiWith(false), device })

      await app.user.click(
        await screen.findByRole("link", { name: "Cancelar" })
      )

      expect(
        await screen.findByRole("heading", { name: "Acme Distribuidora" })
      ).toBeVisible()
      expect(passwordRequests(app.api)).toEqual([])
    })
  }
)

describe("password form", () => {
  it("tells password managers which field is which and shows the rule up front", async () => {
    renderApp("/conta/senha", { api: apiWith(false) })

    expect(await screen.findByLabelText("Senha atual")).toHaveAttribute(
      "autocomplete",
      "current-password"
    )
    expect(screen.getByLabelText("Nova senha")).toHaveAttribute(
      "autocomplete",
      "new-password"
    )
    expect(screen.getByText("Use pelo menos 10 caracteres.")).toBeVisible()
  })

  it("asks for a different password once the field is left, without calling the API", async () => {
    const app = renderApp("/conta/senha", { api: apiWith(false) })

    await app.user.type(await screen.findByLabelText("Senha atual"), TEMPORARY)
    await app.user.type(screen.getByLabelText("Nova senha"), TEMPORARY)
    await app.user.tab()

    expect(
      await screen.findByText("A nova senha precisa ser diferente da atual.")
    ).toBeVisible()
    await app.user.click(screen.getByRole("button", { name: "Alterar senha" }))
    expect(passwordRequests(app.api)).toEqual([])
  })

  it("shows the pending state at once", async () => {
    const api = apiWith(false)
    const release = api.hold("password")
    const app = renderApp("/conta/senha", { api })

    await fillAndSubmit(app)

    expect(
      await screen.findByRole("button", { name: "Alterando senha" })
    ).toBeDisabled()
    release()
    await screen.findByRole("heading", { name: "Acme Distribuidora" })
  })
})

describe("password change errors", () => {
  it("marks a wrong current password at its field and focuses it", async () => {
    const app = renderApp("/conta/senha", { api: apiWith(false) })

    await fillAndSubmit(app, "nao-e-a-senha")

    expect(await screen.findByText("Senha atual incorreta.")).toBeVisible()
    expect(screen.getByLabelText("Senha atual")).toHaveFocus()
    expect(screen.getByLabelText("Senha atual")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
  })

  it("marks a new password the API rejects at its field", async () => {
    const api = apiWith(false).failWith("password", {
      status: 422,
      detail: "new_password: password has 200 characters, expected 10 to 128",
    })
    const app = renderApp("/conta/senha", { api })

    await fillAndSubmit(app)

    expect(
      await screen.findByText(
        "A nova senha precisa ter de 10 a 128 caracteres."
      )
    ).toBeVisible()
    expect(screen.getByLabelText("Nova senha")).toHaveFocus()
  })

  it.each<[string, AuthFailure, string]>([
    [
      "too many attempts",
      { status: 429, headers: { "Retry-After": "600" } },
      "Muitas tentativas. Tente de novo em 10 minutos.",
    ],
    [
      "a busy server",
      { status: 503 },
      "Servidor ocupado. Tente de novo em instantes.",
    ],
    [
      "no connection",
      "network",
      "Sem conexão com o servidor. Confira a internet e tente de novo.",
    ],
    [
      "a concurrent change",
      { status: 409 },
      "Sua senha acabou de ser alterada em outro lugar. Recarregue a página e tente de novo.",
    ],
  ])("explains %s above the button", async (_case, failure, message) => {
    const app = renderApp("/conta/senha", {
      api: apiWith(false).failWith("password", failure),
    })

    await fillAndSubmit(app)

    expect(await screen.findByRole("alert")).toHaveTextContent(message)
    expect(app.router.state.location.pathname).toBe("/conta/senha")
  })

  it("sends an ended session to login, back to this screen after", async () => {
    const api = apiWith(false)
    const app = renderApp("/conta/senha", { api })
    await screen.findByLabelText("Senha atual")
    api.endSession()

    await fillAndSubmit(app)

    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
    expect(app.router.state.location.search).toBe(
      "?redirectTo=%2Fconta%2Fsenha"
    )
    expect(await findToast(SESSION_ENDED)).toBeVisible()
  })
})
