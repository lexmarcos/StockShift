import { act, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it, vi } from "vitest"

import { PERMISSIONS } from "@/lib/authorization"
import {
  ON_PHONE,
  openCharging,
  setPageVisibility,
  tapLink,
} from "@/testing/charge-fixtures"
import { salesSession } from "@/testing/sales-fixtures"

import { readTestReturn } from "./return-reading"
import { keepReturn, savedAttempts } from "./test-memory"

const URL_START = "/conta/teste-infinitepay"
const EVERY_PERMISSION = Object.values(PERMISSIONS)

beforeAll(async () => {
  await import("./test-start")
})

function open({
  url = URL_START,
  permissions = EVERY_PERMISSION,
  onPhone = true,
} = {}) {
  return openCharging(salesSession({ permissions: [...permissions] }), {
    url,
    charging: { ...ON_PHONE, onPhone },
  })
}

function card(name: string) {
  return screen.findByRole("region", { name })
}

/** Taps the test's link and comes back from InfinitePay. */
async function tryOut(app: ReturnType<typeof open>, name: string) {
  const link = within(await card(name)).getByRole("link")
  const href = link.getAttribute("href") ?? ""
  await tapLink(app, link)
  setPageVisibility("hidden")
  setPageVisibility("visible")
  return new URLSearchParams(href.split("?")[1])
}

describe("/conta/teste-infinitepay (temporary InfinitePay return test)", () => {
  it("is reached from Conta by the owner only", async () => {
    const app = open({ url: "/conta" })
    await app.user.click(
      await screen.findByRole("link", { name: /Testar retorno do InfinitePay/ })
    )

    expect(
      await screen.findByRole("heading", { name: "Teste temporário" })
    ).toBeVisible()
  })

  it("is closed to a manager without every permission", async () => {
    const permissions = EVERY_PERMISSION.filter(
      (code) => code !== "roles.manage"
    )
    const app = open({ permissions })
    expect(
      await screen.findByText("Você não tem acesso a esta página.")
    ).toBeVisible()

    await app.user.click(
      screen.getByRole("link", { name: "Voltar para Conta" })
    )

    expect(
      await screen.findByRole("link", { name: /Testar leitor/ })
    ).toBeVisible()
    expect(screen.queryByRole("link", { name: /InfinitePay/ })).toBeNull()
  })

  it.each([
    ["Aprovado no crédito", "credok", "credit"],
    ["Recusado no débito", "debnao", "debit"],
  ])(
    "%s opens InfinitePay on R$ 1,00 and creates nothing",
    async (name, code, method) => {
      const app = open()
      const params = await tryOut(app, name)

      const { order_id: orderId, ...others } = Object.fromEntries(params)
      expect(orderId).toMatch(new RegExp(`^teste-${code}-1-.{4}$`))
      expect(others).toEqual({
        amount: "100",
        payment_method: method,
        installments: "1",
        result_url: "https://loja.test/teste-retorno",
        app_client_referrer: "StockShift",
        af_force_deeplink: "true",
      })
      expect(app.session.sales.requestsTo("createCardCharge")).toEqual([])
      const [attempt, ...older] = savedAttempts()
      expect(older).toEqual([])
      expect(attempt?.orderId).toBe(orderId)
      expect(attempt?.backAt).not.toBeNull()
    }
  )

  it("ignores the second tap, then gives the next try its own order_id", async () => {
    const app = open()
    const link = within(await card("Cancelado no meio")).getByRole("link")
    const first = link.getAttribute("href")

    expect(await tapLink(app, link)).toBe(true)
    expect(link).toHaveAttribute("href", first)
    expect(await tapLink(app, link)).toBe(false)

    expect(savedAttempts()).toHaveLength(1)
    await waitFor(() =>
      expect(link.getAttribute("href")).toContain("order_id=teste-cancel-2-")
    )
  })

  it("lets one order_id leave only once, even in the same instant", async () => {
    open()
    const link = within(await card("Cancelado no meio")).getByRole("link")
    const followed: boolean[] = []
    const stayHere = (event: MouseEvent) => {
      followed.push(!event.defaultPrevented)
      event.preventDefault()
    }
    document.addEventListener("click", stayHere)

    act(() => {
      link.click()
      link.click()
    })
    document.removeEventListener("click", stayHere)

    expect(followed).toEqual([true, false])
    expect(savedAttempts()).toHaveLength(1)
  })

  it("says loudly that no return came, on the page and in the copied text", async () => {
    const app = open()
    await tryOut(app, "Recusado no débito")
    const copied = vi.spyOn(navigator.clipboard, "writeText")
    const tried = within(await card("Recusado no débito"))
    expect(tried.getByText("Falta marcar se o retorno veio")).toBeVisible()

    await app.user.click(tried.getByRole("radio", { name: "Recusado" }))
    await app.user.click(tried.getByRole("radio", { name: "Não abriu" }))

    expect(tried.getByText("Nenhum retorno veio")).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: "Copiar todos os testes" })
    )
    const text = copied.mock.lastCall?.[0]
    expect(text).toContain("InfinitePay mostrou: Recusado")
    expect(text).toContain("Retorno: Nenhum retorno veio")
  })

  it("knows by itself of a return this same browser got", async () => {
    const app = open()
    const params = await tryOut(app, "Recusado no crédito")
    keepReturn({
      id: "r-1",
      at: "2026-12-27T23:14:05Z",
      where: "Android · app instalado",
      reading: readTestReturn(`?order_id=${params.get("order_id")}`),
    })
    setPageVisibility("visible")

    const tried = within(await card("Recusado no crédito"))
    expect(
      await tried.findByText("Retorno recebido aqui em 27/12/2026, 20:14:05")
    ).toBeVisible()
    expect(tried.queryByRole("radio", { name: "Não abriu" })).toBeNull()
  })

  it("erases the tries only when asked twice", async () => {
    const app = open()
    await tryOut(app, "Sem internet")

    await app.user.click(await screen.findByRole("button", { name: "Apagar" }))
    expect(savedAttempts()).toHaveLength(1)
    await app.user.click(screen.getByRole("button", { name: "Sim, apagar" }))

    expect(savedAttempts()).toEqual([])
    expect(screen.queryByRole("button", { name: "Apagar" })).toBeNull()
  })

  it("on a computer offers no link, only where to open it", async () => {
    open({ onPhone: false })

    expect(
      await screen.findByText(/^Abra esta página no celular/)
    ).toBeVisible()
    expect(screen.queryByRole("link", { name: /Abrir InfinitePay/ })).toBeNull()
  })
})
