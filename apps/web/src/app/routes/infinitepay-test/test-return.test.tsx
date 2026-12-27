import { cleanup, render, screen, waitFor } from "@testing-library/react"
import {
  createMemoryRouter,
  RouterProvider,
  type InitialEntry,
} from "react-router"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { z } from "zod"

import { AppProvider } from "@/app/provider"
import { createRoutes } from "@/app/router"
import { createQueryClient } from "@/lib/react-query"
import { createToasts } from "@/lib/toasts"
import { renderApp } from "@/testing/render-app"

import { saveAttempts } from "./test-memory"

const NSU = "3e8c3b1e-6d4b-43fd-98e7-0f16e6584b5a"
const ORDER_ID = "teste-debnao-2-k7pq"
const WHO = {
  user_id: "user-secret",
  access_id: "access-secret",
  handle: "handle-secret",
  merchant_document: "document-secret",
}
const COMPLETE = {
  order_id: ORDER_ID,
  nsu: NSU,
  aut: "QDSLRR",
  card_brand: "visa",
  ...WHO,
}

beforeAll(async () => {
  await import("./test-return")
})
afterEach(() => {
  vi.restoreAllMocks()
})

function urlOf(fields: Record<string, string>): string {
  return `/teste-retorno?${new URLSearchParams(fields).toString()}`
}

/** InfinitePay opens the page in a browser where nobody logged in. */
function open(fields: Record<string, string>) {
  const asked = vi.spyOn(window, "fetch")
  const app = renderApp(urlOf(fields))
  const copied = vi.spyOn(navigator.clipboard, "writeText")
  const copy = async (name: string) => {
    await app.user.click(await screen.findByRole("button", { name }))
    await waitFor(() => expect(copied).toHaveBeenCalled())
    return copied.mock.lastCall?.[0] ?? ""
  }
  return { ...app, asked, copy }
}

/** The history entry as a new load of the page finds it. */
function openAgain(entry: InitialEntry) {
  const router = createMemoryRouter(createRoutes(), { initialEntries: [entry] })
  render(
    <AppProvider
      queryClient={createQueryClient()}
      toastManager={createToasts()}
    >
      <RouterProvider router={router} />
    </AppProvider>
  )
}

describe("/teste-retorno (temporary InfinitePay return test)", () => {
  it("cleans the address, shows and keeps what came, and asks no server", async () => {
    const logged = [
      vi.spyOn(console, "log"),
      vi.spyOn(console, "warn"),
      vi.spyOn(console, "error"),
    ]
    const app = open(COMPLETE)

    expect(await screen.findByText(NSU)).toBeVisible()
    expect(app.router.state.location).toMatchObject({
      pathname: "/teste-retorno",
      search: "",
      hash: "",
    })
    expect(
      screen.getAllByText("Recusado no débito · tentativa 2")[0]
    ).toBeVisible()
    expect(screen.getAllByText("veio")).toHaveLength(4)
    const text = await app.copy("Copiar resultado")
    const all = await app.copy("Copiar todos")
    expect(text).toContain("3. aut: QDSLRR")
    expect(text).toContain("5. user_id: veio")
    const everywhere = [
      text,
      all,
      document.documentElement.outerHTML,
      JSON.stringify(Object.entries(window.localStorage)),
      JSON.stringify(app.router.state.location),
    ].join("\n")
    expect(everywhere).not.toContain("secret")
    expect(app.asked).not.toHaveBeenCalled()
    for (const spy of logged) expect(spy).not.toHaveBeenCalled()
  })

  it("shows nothing and keeps nothing while the address still has the codes", async () => {
    const kept: string[] = []
    const app = open(COMPLETE)
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      kept.push(app.router.state.location.search)
    })

    await screen.findByText(NSU)

    expect(kept.length).toBeGreaterThan(0)
    expect(new Set(kept)).toEqual(new Set([""]))
  })

  it("with no field at all, says that is a result too", async () => {
    const app = open({})

    expect(
      await screen.findByText(/^Nenhum campo veio\. Se foi o InfinitePay/)
    ).toBeVisible()
    expect(await app.copy("Copiar resultado")).toContain("Nenhum campo veio")
  })

  it("says so when the charge was a real one", async () => {
    open({ order_id: "ss-2222222222222222222", nsu: NSU, aut: "QDSLRR" })

    expect(
      await screen.findByText(/^Isto é de uma cobrança de verdade/)
    ).toBeVisible()
    expect(document.body.textContent).not.toContain("ss-2222222222222222222")
  })

  it("writes hostile values as text", async () => {
    open({ order_id: ORDER_ID, aut: "<img src=x onerror=alert(1)>" })

    expect(
      await screen.findByText("<img src=x onerror=alert(1)>")
    ).toBeVisible()
    expect(document.querySelector("img[src='x']")).toBeNull()
  })

  it("a reload shows the same return instead of an empty one", async () => {
    const first = open(COMPLETE)
    await screen.findByText(NSU)
    const { location } = first.router.state
    cleanup()

    openAgain(location)

    expect(await screen.findByText(NSU)).toBeVisible()
    expect(
      screen.getByRole("heading", { name: "Guardados neste navegador (1)" })
    ).toBeVisible()
  })

  it("the same clean address opened anew counts as a return with nothing", async () => {
    const first = open(COMPLETE)
    await screen.findByText(NSU)
    const { location } = first.router.state
    cleanup()
    // Another load of the page, by a link and not by "recarregar".
    const load = {
      type: "navigate",
      name: "",
      entryType: "navigation",
      startTime: 0,
      duration: 0,
      toJSON: () => ({}),
    }
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([load])
    const before = z.object({ testReturn: z.string() }).parse(location.state)
    openAgain({ ...location, state: { ...before, load: 1 } })

    expect(await screen.findByText(/^Nenhum campo veio\./)).toBeVisible()
    expect(
      screen.getByRole("heading", { name: "Guardados neste navegador (2)" })
    ).toBeVisible()
  })

  it("lists the returns of this browser until erased", async () => {
    open(COMPLETE)
    await screen.findByText(NSU)
    cleanup()
    const app = open({ order_id: "teste-cancel-1-abcd" })
    expect(
      await screen.findByRole("heading", {
        name: "Guardados neste navegador (2)",
      })
    ).toBeVisible()
    const all = await app.copy("Copiar todos")
    expect(all).toContain("Cancelado no meio · tentativa 1")
    expect(all).toContain("Recusado no débito · tentativa 2")

    await app.user.click(screen.getByRole("button", { name: "Apagar" }))
    await app.user.click(screen.getByRole("button", { name: "Sim, apagar" }))

    expect(
      await screen.findByText("Nenhum retorno guardado neste navegador.")
    ).toBeVisible()
    expect(JSON.stringify(Object.values(window.localStorage))).not.toContain(
      "teste-"
    )
  })

  it("leads back to the tests only where they started", async () => {
    open(COMPLETE)
    expect(
      await screen.findByText(/^Volte ao StockShift pelo ícone/)
    ).toBeVisible()
    cleanup()
    saveAttempts([
      {
        orderId: ORDER_ID,
        openedAt: "2026-12-27T23:14:05Z",
        backAt: null,
        said: null,
        page: null,
      },
    ])

    open(COMPLETE)

    expect(
      await screen.findByRole("link", { name: "Voltar aos testes" })
    ).toHaveAttribute("href", "/conta/teste-infinitepay")
  })
})
