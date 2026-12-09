import { onlineManager } from "@tanstack/react-query"
import { act, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import { FakeAuthApi } from "@/testing/fake-auth-api"
import { renderApp } from "@/testing/render-app"

// The installed app opened without signal: the service worker serves the
// shell, but the session check can't reach the API (TanStack pauses it).

const EMAIL = "ana@acme.com"
const OFFLINE = /Sem internet\. Confira o Wi-Fi ou os dados móveis/

function loggedIn(): FakeAuthApi {
  return new FakeAuthApi()
    .withAccount({ email: EMAIL, password: "senha-forte-123" })
    .loggedInAs(EMAIL)
}

afterEach(() => {
  onlineManager.setOnline(true)
})

describe("opening the app offline", () => {
  it.each(["/", "/conta/leitor", "/entrar"])(
    "says %s waits for the internet instead of spinning",
    async (url) => {
      onlineManager.setOnline(false)
      renderApp(url, { api: loggedIn() })

      expect(await screen.findByText(OFFLINE)).toBeVisible()
    }
  )

  it("carries on by itself when the connection returns", async () => {
    onlineManager.setOnline(false)
    renderApp("/conta", { api: loggedIn() })
    await screen.findByText(OFFLINE)

    act(() => onlineManager.setOnline(true))

    expect(await screen.findByRole("heading", { name: "Conta" })).toBeVisible()
    expect(screen.queryByText(OFFLINE)).not.toBeInTheDocument()
  })
})
