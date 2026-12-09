import { screen, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { FakeAuthApi } from "@/testing/fake-auth-api"
import { preloadLabelChunks } from "@/testing/preload-label-chunks"
import { renderApp } from "@/testing/render-app"

beforeAll(preloadLabelChunks)

const EMAIL = "ana@acme.com"

function loggedIn(): FakeAuthApi {
  return new FakeAuthApi()
    .withAccount({ email: EMAIL, password: "senha-forte-123" })
    .loggedInAs(EMAIL)
}

describe("/conta/etiquetas (temporary label test page)", () => {
  it("is reached from Conta and lists the made-up codes, grouped", async () => {
    const { user } = renderApp("/conta", { api: loggedIn() })

    await user.click(
      await screen.findByRole("link", { name: /Testar etiquetas/ })
    )

    expect(
      await screen.findByRole("heading", { name: "Testar etiquetas" })
    ).toBeVisible()
    expect(screen.getByText("7K3 QX9M")).toBeVisible()
    expect(screen.getByRole("link", { name: "Testar leitor" })).toHaveAttribute(
      "href",
      "/conta/leitor"
    )
  })

  it("opens the label generator with the test labels", async () => {
    const { user } = renderApp("/conta/etiquetas", { api: loggedIn() })

    await user.click(
      await screen.findByRole("button", { name: "Imprimir etiquetas" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Imprimir etiquetas",
    })

    expect(
      await within(dialog).findByRole("img", {
        name: /6 etiquetas em 1 folha/,
      })
    ).toBeVisible()
  })
})
