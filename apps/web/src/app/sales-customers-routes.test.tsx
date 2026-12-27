import { screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { shownBrl } from "@/testing/catalog-fixtures"
import { findToast } from "@/testing/find-toast"
import { typeInScanner } from "@/testing/inventory-fixtures"
import type { Device } from "@/testing/render-app"
import {
  choosePayment,
  openSales,
  preloadSalesRoutes,
  salesSession,
} from "@/testing/sales-fixtures"

beforeAll(preloadSalesRoutes)

const DEVICES: Device[] = ["phone", "desktop"]

/** Maria (84) 99876-5432, João without a phone, Ana Paula archived. */
function withCustomers(options: Parameters<typeof salesSession>[0] = {}) {
  const session = salesSession(options)
  session.sales
    .withCustomer({ id: "c-maria", name: "Maria Souza", phone: "84998765432" })
    .withCustomer({ id: "c-joao", name: "João Lima" })
    .withCustomer({ id: "c-ana", name: "Ana Paula", archived: true })
  return session
}

async function rows(): Promise<string[]> {
  const list = await screen.findByRole("list", { name: "Clientes" })
  return within(list)
    .getAllByRole("link")
    .map((link) => link.textContent ?? "")
}

describe.each(DEVICES)("Clientes (%s)", (device) => {
  it("lists the active customers by name and searches by name or phone", async () => {
    const app = openSales("/vendas/clientes", device, withCustomers())

    await waitFor(async () =>
      expect(await rows()).toEqual([
        "João LimaSem telefone",
        "Maria Souza(84) 99876-5432",
      ])
    )
    await app.user.type(
      screen.getByRole("searchbox", { name: "Buscar clientes" }),
      "9987"
    )
    await waitFor(async () =>
      expect(await rows()).toEqual(["Maria Souza(84) 99876-5432"])
    )
    await app.user.click(screen.getByRole("button", { name: "Limpar busca" }))
    await app.user.click(screen.getByRole("button", { name: "Arquivados" }))
    await waitFor(async () =>
      expect(await rows()).toEqual(["Ana PaulaSem telefone"])
    )
  })

  it("registers a customer, checking the phone first", async () => {
    const session = withCustomers()
    const app = openSales("/vendas/clientes/novo", device, session)
    await app.user.type(await screen.findByLabelText("Nome"), "Rita Alves")
    const phone = screen.getByLabelText("Telefone (opcional)")
    await app.user.type(phone, "9876-5432")
    await app.user.click(
      screen.getByRole("button", { name: "Cadastrar cliente" })
    )
    expect(phone).toHaveAccessibleDescription(
      "Telefone com DDD, como (84) 99876-5432."
    )
    expect(session.sales.requestsTo("createCustomer")).toHaveLength(0)

    await app.user.clear(phone)
    await app.user.type(phone, "+55 (84) 3321-1234")
    await app.user.click(
      screen.getByRole("button", { name: "Cadastrar cliente" })
    )

    expect(await findToast("Cliente cadastrado")).toBeVisible()
    expect(
      await screen.findByRole("heading", { name: "Rita Alves" })
    ).toBeVisible()
    expect(screen.getByText("(84) 3321-1234")).toBeVisible()
    expect(session.sales.requestsTo("createCustomer")[0]?.body).toEqual({
      name: "Rita Alves",
      phone: "8433211234",
    })
  })

  it("puts a phone another customer has on the phone field", async () => {
    const app = openSales("/vendas/clientes/novo", device, withCustomers())
    await app.user.type(await screen.findByLabelText("Nome"), "Maria S.")
    await app.user.type(
      screen.getByLabelText("Telefone (opcional)"),
      "84 99876-5432"
    )
    await app.user.click(
      screen.getByRole("button", { name: "Cadastrar cliente" })
    )

    await waitFor(() =>
      expect(
        screen.getByLabelText("Telefone (opcional)")
      ).toHaveAccessibleDescription(
        "O telefone (84) 99876-5432 já é de outro cliente."
      )
    )
  })

  it("edits only what changed, and erasing the phone removes it", async () => {
    const session = withCustomers()
    const app = openSales("/vendas/clientes/c-maria/editar", device, session)
    const name = await screen.findByLabelText("Nome")
    await waitFor(() => expect(name).toHaveValue("Maria Souza"))
    await app.user.clear(screen.getByLabelText("Telefone (opcional)"))
    await app.user.click(screen.getByRole("button", { name: "Salvar cliente" }))

    expect(await findToast("Cliente salvo")).toBeVisible()
    expect(session.sales.requestsTo("updateCustomer")[0]?.body).toEqual({
      phone: "",
    })
    expect(
      await screen.findByRole("heading", { name: "Maria Souza" })
    ).toBeVisible()
    expect(screen.getByText("Sem telefone")).toBeVisible()
  })

  it("archives without asking, with Desfazer, and lists the customer's purchases", async () => {
    const session = withCustomers()
    session.inventory.withStock({
      store: "Natal",
      variantId: "v-sab",
      quantity: 1,
    })
    session.sales.withSale({
      store: "Natal",
      codes: session.inventory.unitCodes("Natal"),
      customerId: "c-maria",
    })
    const app = openSales("/vendas/clientes/c-maria", device, session)
    const purchases = await screen.findByRole("list", { name: "Compras" })
    expect(within(purchases).getByText(shownBrl(990))).toBeVisible()

    await app.user.click(
      screen.getByRole("button", { name: "Arquivar cliente" })
    )

    expect(await findToast("Cliente arquivado")).toBeVisible()
    expect(
      await screen.findByText(
        "Arquivado: não pode ser escolhido em novas vendas"
      )
    ).toBeVisible()
    await app.user.click(screen.getByRole("button", { name: "Desfazer" }))
    expect(await findToast("Cliente reativado")).toBeVisible()
    await waitFor(() =>
      expect(session.sales.customer("Maria Souza").archived).toBe(false)
    )
  })

  it("lets a role that only cancels read customers, not change them", async () => {
    const session = withCustomers({ permissions: ["sales.cancel"] })
    openSales("/vendas/clientes/c-maria", device, session)

    expect(
      await screen.findByRole("heading", { name: "Maria Souza" })
    ).toBeVisible()
    expect(screen.queryByRole("link", { name: "Editar cliente" })).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Arquivar cliente" })
    ).toBeNull()
  })
})

/** One Sabonete in Natal, with the customers. */
function stocked() {
  const session = withCustomers()
  session.inventory.withStock({
    store: "Natal",
    variantId: "v-sab",
    quantity: 1,
  })
  return { session, code: session.inventory.unitCodes("Natal")[0] ?? "" }
}

async function scanOne(app: ReturnType<typeof openSales>, code: string) {
  await app.user.click(
    await screen.findByRole("button", { name: "Ler etiquetas" })
  )
  await typeInScanner(app.user, "Ler etiquetas", code)
  const scanner = screen.getByRole("dialog", { name: "Ler etiquetas" })
  await within(scanner).findByText(`Sabonete · ${shownBrl(990)}`)
  await app.user.click(within(scanner).getByRole("button", { name: "Fechar" }))
  await screen.findByRole("list", { name: "Itens da venda" })
}

describe.each(DEVICES)("the sale's customer (%s)", (device) => {
  it("picks a customer by searching, and the sale names them", async () => {
    const { session, code } = stocked()
    const app = openSales("/vendas/nova", device, session)
    await scanOne(app, code)

    await app.user.click(
      screen.getByRole("button", { name: "Escolher cliente" })
    )
    const picker = await screen.findByRole("dialog", {
      name: "Cliente da venda",
    })
    await app.user.type(
      within(picker).getByRole("searchbox", { name: "Buscar clientes" }),
      "mari"
    )
    await app.user.click(
      await within(picker).findByRole("button", { name: /^Maria Souza/ })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Cliente da venda" })
      ).toBeNull()
    )
    expect(screen.getByText("Maria Souza")).toBeVisible()
    await choosePayment(app.user, "Pix")
    await app.user.click(
      screen.getByRole("button", { name: "Finalizar venda" })
    )

    expect(await findToast(`Venda finalizada: ${shownBrl(990)}`)).toBeVisible()
    expect(session.sales.requestsTo("createSale")[0]?.body).toMatchObject({
      customer_id: "c-maria",
    })
  })

  it("registers a new customer without leaving the sale; a taken phone leads to its owner", async () => {
    const { session, code } = stocked()
    const app = openSales("/vendas/nova", device, session)
    await scanOne(app, code)
    await app.user.click(
      screen.getByRole("button", { name: "Escolher cliente" })
    )
    const picker = await screen.findByRole("dialog", {
      name: "Cliente da venda",
    })
    await app.user.type(
      within(picker).getByRole("searchbox", { name: "Buscar clientes" }),
      "Rita"
    )
    await within(picker).findByText("Nenhum cliente com “Rita”.")
    await app.user.click(
      within(picker).getByRole("button", { name: "Cadastrar cliente" })
    )
    const form = await screen.findByRole("dialog", {
      name: "Cadastrar cliente",
    })
    expect(within(form).getByLabelText("Nome")).toHaveValue("Rita")
    await app.user.type(
      within(form).getByLabelText("Telefone (opcional)"),
      "(84) 99876-5432"
    )
    await app.user.click(
      within(form).getByRole("button", { name: "Cadastrar e escolher" })
    )
    await app.user.click(
      await within(form).findByRole("button", { name: "Buscar pelo telefone" })
    )
    const search = await screen.findByRole("dialog", {
      name: "Cliente da venda",
    })
    await app.user.click(
      await within(search).findByRole("button", { name: /^Maria Souza/ })
    )
    expect(await screen.findByText("Maria Souza")).toBeVisible()

    await app.user.click(screen.getByRole("button", { name: "Trocar cliente" }))
    const again = await screen.findByRole("dialog", {
      name: "Cliente da venda",
    })
    await app.user.click(
      within(again).getByRole("button", { name: "Cadastrar cliente" })
    )
    const fresh = await screen.findByRole("dialog", {
      name: "Cadastrar cliente",
    })
    await app.user.type(within(fresh).getByLabelText("Nome"), "Rita Alves")
    await app.user.click(
      within(fresh).getByRole("button", { name: "Cadastrar e escolher" })
    )

    expect(await screen.findByText("Rita Alves")).toBeVisible()
    expect(session.sales.customer("Rita Alves").phone).toBeNull()
  })
})
