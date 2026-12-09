import { act, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { TAB_BAR_VIEWPORT_QUERY } from "@/hooks/use-device-traits"
import { getMeQueryOptions } from "@/lib/auth"
import { ownerSession } from "@/testing/access-fixtures"
import { FakeAuthApi } from "@/testing/fake-auth-api"
import { renderApp, type Device } from "@/testing/render-app"

const EMAIL = "ana@acme.com"
const PASSWORD = "senha-forte-123"

function loggedIn(permissions: string[] = [], mustChange = false): FakeAuthApi {
  return new FakeAuthApi()
    .withAccount({
      email: EMAIL,
      password: PASSWORD,
      permissions,
      must_change_password: mustChange,
    })
    .loggedInAs(EMAIL)
}

function sections() {
  return screen.queryByRole("navigation", { name: "Seções" })
}

describe("app shell by route", () => {
  it.each(["/", "/conta"])("frames %s with the sections", async (url) => {
    renderApp(url, { api: loggedIn() })

    await screen.findByRole("heading", { level: 1 })
    expect(sections()).toBeInTheDocument()
  })

  it.each(["/entrar", "/criar-conta"])("leaves %s bare", async (url) => {
    renderApp(url)

    await screen.findByRole("heading", { level: 1 })
    expect(sections()).not.toBeInTheDocument()
  })

  it("leaves the forced password change bare: no way around it", async () => {
    renderApp("/", { api: loggedIn([], true) })

    await screen.findByRole("heading", { name: "Crie uma senha sua" })
    expect(sections()).not.toBeInTheDocument()
  })
})

describe("tab bar and sidebar", () => {
  it("shows a bottom tab bar on phones", async () => {
    renderApp("/", { api: loggedIn(), device: "phone" })

    const nav = await screen.findByRole("navigation", { name: "Seções" })
    expect(nav.closest("[data-slot=sidebar]")).toBeNull()
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent)
    ).toEqual(["Início", "Produtos", "Conta"])
  })

  it("shows the sidebar with the same sections on desktop", async () => {
    renderApp("/", { api: loggedIn(), device: "desktop" })

    const nav = await screen.findByRole("navigation", { name: "Seções" })
    expect(nav.closest("[data-slot=sidebar]")).not.toBeNull()
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent)
    ).toEqual(["Início", "Produtos", "Conta"])
  })

  it("switches when the viewport crosses lg, keeping the page", async () => {
    const app = renderApp("/", { api: loggedIn(), device: "phone" })
    await screen.findByRole("navigation", { name: "Seções" })
    const heading = screen.getByRole("heading", { name: "Acme Distribuidora" })

    act(() => app.media.set(TAB_BAR_VIEWPORT_QUERY, false))

    // The tab bar's nav has the same name and is still there until the
    // switch renders: wait for the condition, not for any "Seções" nav.
    await waitFor(() =>
      expect(
        screen
          .getByRole("navigation", { name: "Seções" })
          .closest("[data-slot=sidebar]")
      ).not.toBeNull()
    )
    expect(screen.getByRole("heading", { name: "Acme Distribuidora" })).toBe(
      heading
    )
  })

  it.each<Device>(["phone", "desktop"])(
    "marks the current section beyond color and navigates on %s",
    async (device) => {
      const app = renderApp("/", { api: loggedIn(), device })
      const nav = await screen.findByRole("navigation", { name: "Seções" })
      expect(within(nav).getByRole("link", { name: "Início" })).toHaveAttribute(
        "aria-current",
        "page"
      )

      await app.user.click(within(nav).getByRole("link", { name: "Conta" }))

      expect(
        await screen.findByRole("heading", { name: "Conta" })
      ).toBeVisible()
      expect(within(nav).getByRole("link", { name: "Conta" })).toHaveAttribute(
        "aria-current",
        "page"
      )
      expect(
        within(nav).getByRole("link", { name: "Início" })
      ).not.toHaveAttribute("aria-current")
    }
  )

  it("keeps Conta selected on the pages below it", async () => {
    const { auth, access } = ownerSession()
    renderApp("/conta/usuarios", { api: auth, access })

    const nav = await screen.findByRole("navigation", { name: "Seções" })
    expect(within(nav).getByRole("link", { name: "Conta" })).toHaveAttribute(
      "aria-current",
      "page"
    )
  })
})

describe("Conta", () => {
  it("shows who is logged in and where", async () => {
    renderApp("/conta", { api: loggedIn() })

    await screen.findByRole("heading", { name: "Conta" })
    expect(screen.getByText("Ana Souza")).toBeVisible()
    expect(screen.getByText("ana@acme.com")).toBeVisible()
    expect(
      screen.getByText("Acme Distribuidora", { selector: "dd" })
    ).toBeVisible()
    expect(screen.getByRole("link", { name: "Alterar senha" })).toHaveAttribute(
      "href",
      "/conta/senha?redirectTo=%2Fconta"
    )
    expect(screen.getByRole("button", { name: "Sair" })).toBeVisible()
  })

  it.each([
    [[], []],
    [["users.manage"], ["Usuários"]],
    [["roles.manage"], ["Papéis"]],
    [
      ["roles.manage", "users.manage"],
      ["Usuários", "Papéis"],
    ],
  ])("with %j lists %j under Empresa", async (permissions, expected) => {
    renderApp("/conta", { api: loggedIn(permissions) })
    await screen.findByRole("heading", { name: "Conta" })

    for (const label of ["Usuários", "Papéis"]) {
      const link = screen.queryByRole("link", { name: new RegExp(`^${label}`) })
      if (expected.includes(label)) expect(link).toBeVisible()
      else expect(link).not.toBeInTheDocument()
    }
  })
})

describe("pages behind a permission", () => {
  it.each(["/conta/usuarios", "/conta/papeis"])(
    "says %s is off limits to someone without the permission",
    async (url) => {
      const app = renderApp(url, { api: loggedIn() })

      expect(
        await screen.findByText("Você não tem acesso a esta página.")
      ).toBeVisible()
      await app.user.click(
        screen.getByRole("link", { name: "Voltar para Conta" })
      )
      expect(
        await screen.findByRole("heading", { name: "Conta" })
      ).toBeVisible()
    }
  )

  it("reloads the user when the API says the permission is gone", async () => {
    const { auth, access } = ownerSession()
    access.failWith("users", {
      status: 403,
      detail: "missing permission users.manage",
    })
    const app = renderApp("/conta/usuarios", { api: auth, access })
    const meCalls = () => auth.requests.filter((r) => r.route === "me").length
    await screen.findByRole("heading", { name: "Usuários" })
    const before = meCalls()

    expect(
      await screen.findByText("Você não tem acesso a esta página.")
    ).toBeVisible()
    await waitFor(() => expect(meCalls()).toBeGreaterThan(before))
    expect(
      app.queryClient.getQueryState(getMeQueryOptions().queryKey)?.status
    ).toBe("success")
  })
})
