import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { loadAppShell, type ShellModule } from "@/app/lazy-shell"
import { AppShell } from "@/components/layouts/app-shell"
import { FakeAuthApi } from "@/testing/fake-auth-api"
import { createHold } from "@/testing/fake-http"
import { renderApp } from "@/testing/render-app"

const EMAIL = "ana@acme.com"
const PASSWORD = "senha-forte-123"

/**
 * Stands in for the shell chunk's network fetch: counts calls, and either
 * waits for `release()` before giving the real shell or fails like a chunk
 * that no longer exists after a deploy.
 */
class ScriptedShellChunk {
  calls = 0
  private readonly hold = createHold()

  private readonly outcome: "held" | "missing"

  constructor(outcome: "held" | "missing") {
    this.outcome = outcome
  }

  readonly load = async (): Promise<ShellModule> => {
    this.calls += 1
    if (this.outcome === "missing") {
      throw new TypeError("Failed to fetch dynamically imported module")
    }
    await this.hold.promise
    const module = await import("@/components/layouts/app-shell")
    return { default: module.AppShell }
  }

  release(): void {
    this.hold.release()
  }
}

function account(mustChange = false): FakeAuthApi {
  return new FakeAuthApi().withAccount({
    email: EMAIL,
    password: PASSWORD,
    must_change_password: mustChange,
  })
}

function sections() {
  return screen.queryByRole("navigation", { name: "Seções" })
}

describe("shell chunk: fetched only after login", () => {
  it("is the real AppShell (the loader production uses)", async () => {
    expect((await loadAppShell()).default).toBe(AppShell)
  })

  it("sends an anonymous visitor of / to login without fetching it", async () => {
    const chunk = new ScriptedShellChunk("held")
    renderApp("/", { loadShell: chunk.load })

    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
    expect(chunk.calls).toBe(0)
  })

  it("doesn't fetch it on a pending password change (outside the shell)", async () => {
    const chunk = new ScriptedShellChunk("held")
    renderApp("/", {
      api: account(true).loggedInAs(EMAIL),
      loadShell: chunk.load,
    })

    await screen.findByRole("heading", { name: "Crie uma senha sua" })
    expect(chunk.calls).toBe(0)
  })
})

describe("shell chunk: preloaded once a guest turns out signed in", () => {
  it("starts the fetch from the login screen's redirect", async () => {
    const chunk = new ScriptedShellChunk("held")
    renderApp("/entrar?redirectTo=%2Fconta%2Fsenha", {
      api: account().loggedInAs(EMAIL),
      loadShell: chunk.load,
    })

    // /conta/senha is outside the shell: only the preload can have asked.
    await screen.findByRole("heading", { name: "Alterar senha" })
    expect(chunk.calls).toBe(1)
  })
})

describe("shell chunk: while it loads", () => {
  it("keeps the guard's spinner on a signed-in visit, then frames the page", async () => {
    const chunk = new ScriptedShellChunk("held")
    renderApp("/", { api: account().loggedInAs(EMAIL), loadShell: chunk.load })

    await waitFor(() => expect(chunk.calls).toBe(1))
    expect(screen.getByRole("status")).toHaveTextContent("Carregando")
    expect(screen.queryByRole("heading")).not.toBeInTheDocument()

    chunk.release()

    expect(
      await screen.findByRole("heading", { name: "Acme Distribuidora" })
    ).toBeVisible()
    expect(sections()).toBeInTheDocument()
  })

  it("shows the spinner, not a blank screen, between login and the shell", async () => {
    const chunk = new ScriptedShellChunk("held")
    const { router, user } = renderApp("/entrar", {
      api: account(),
      loadShell: chunk.load,
    })
    await user.type(await screen.findByLabelText("E-mail"), EMAIL)
    await user.type(screen.getByLabelText("Senha"), PASSWORD)

    await user.click(screen.getByRole("button", { name: "Entrar" }))

    await waitFor(() => expect(router.state.location.pathname).toBe("/"))
    expect(chunk.calls).toBe(1)
    expect(screen.getByRole("status")).toHaveTextContent("Carregando")
    chunk.release()
    expect(
      await screen.findByRole("heading", { name: "Acme Distribuidora" })
    ).toBeVisible()
  })
})

describe("shell chunk: when it fails", () => {
  it("offers a reload in pt-BR (e.g. an old tab after a deploy)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const chunk = new ScriptedShellChunk("missing")
    renderApp("/", { api: account().loggedInAs(EMAIL), loadShell: chunk.load })

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Esta tela não abriu. Recarregue a página para tentar de novo."
    )
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeVisible()
    expect(sections()).not.toBeInTheDocument()
  })
})
