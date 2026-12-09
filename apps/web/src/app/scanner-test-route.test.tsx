import { screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { FakeAuthApi } from "@/testing/fake-auth-api"
import { renderApp } from "@/testing/render-app"

const EMAIL = "ana@acme.com"

function loggedIn(): FakeAuthApi {
  return new FakeAuthApi()
    .withAccount({ email: EMAIL, password: "senha-forte-123" })
    .loggedInAs(EMAIL)
}

afterEach(() => vi.unstubAllGlobals())

describe("/conta/leitor (temporary scanner test page)", () => {
  it("is reached from Conta", async () => {
    const { user } = renderApp("/conta", { api: loggedIn() })

    await user.click(await screen.findByRole("link", { name: /Testar leitor/ }))

    expect(
      await screen.findByRole("heading", { name: "Testar leitor" })
    ).toBeVisible()
  })

  it("lists what the scanner read, here typed on a page without HTTPS", async () => {
    vi.stubGlobal("isSecureContext", false)
    const { user } = renderApp("/conta/leitor", { api: loggedIn() })
    expect(
      await screen.findByText("Nenhum código lido ainda.", { exact: false })
    ).toBeVisible()

    await user.click(screen.getByRole("button", { name: "Abrir leitor" }))
    // The scanner's chunk loads on first open.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A câmera só funciona em conexão segura."
    )
    await user.click(screen.getByRole("button", { name: "Digitar código" }))
    await user.type(screen.getByLabelText("Código"), "7891234567895")
    await user.click(screen.getByRole("button", { name: "Usar código" }))
    await user.click(screen.getByRole("button", { name: "Fechar" }))

    expect(await screen.findByText("7891234567895")).toBeVisible()
    expect(screen.getByText(/Código de barras \(EAN-13\)/)).toBeVisible()
  })
})
