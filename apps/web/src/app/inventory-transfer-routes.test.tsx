import { cleanup, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { pickOption } from "@/testing/catalog-fixtures"
import { withWrongCheck } from "@/testing/fake-inventory-rules"
import { findToast } from "@/testing/find-toast"
import {
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  sentKeys,
  typeInScanner,
} from "@/testing/inventory-fixtures"

beforeAll(preloadInventoryRoutes)

/** Kaiak 25 ml: 3 in Natal, 1 in Janduís. */
function stocked(options: Parameters<typeof inventorySession>[0] = {}) {
  const session = inventorySession(options)
  session.inventory
    .withStock({ store: "Natal", variantId: "v-kaiak-25", quantity: 3 })
    .withStock({ store: "Janduís", variantId: "v-kaiak-25", quantity: 1 })
  const natal = session.inventory.unitCodes("Natal")
  const janduis = session.inventory.unitCodes("Janduís")
  return { session, natal, janduis }
}

async function closeScanner(
  user: ReturnType<typeof openInventory>["user"],
  title: string
) {
  await user.click(
    within(screen.getByRole("dialog", { name: title })).getByRole("button", {
      name: "Fechar",
    })
  )
}

describe("Transferências", () => {
  it("lists what's on its way first, then what's done, in words", async () => {
    const { session, natal } = stocked()
    session.inventory
      .withTransfer({
        id: "t-done",
        from: "Natal",
        to: "Janduís",
        codes: [natal[0] ?? ""],
        received: [natal[0] ?? ""],
        completed: "return",
      })
      .withTransfer({
        id: "t-open",
        from: "Natal",
        to: "Janduís",
        codes: [natal[1] ?? "", natal[2] ?? ""],
      })
    openInventory("/estoque/transferencias", "desktop", session)

    const open = await screen.findByRole("list", { name: "A caminho" })
    expect(within(open).getByText("Natal → Janduís")).toBeVisible()
    expect(within(open).getByText("0 de 2 recebidas")).toBeVisible()
    const done = await screen.findByRole("list", { name: "Concluídas" })
    expect(within(done).getByText("Concluída")).toBeVisible()
    expect(within(done).getByRole("link")).toHaveAttribute(
      "href",
      "/estoque/transferencias/t-done"
    )
  })

  it("is reached from the Estoque home", async () => {
    const app = openInventory("/estoque", "phone", stocked().session)

    await app.user.click(
      await screen.findByRole("link", { name: "Transferências" })
    )

    expect(
      await screen.findByRole("heading", { name: "Transferências" })
    ).toBeVisible()
    expect(
      screen.getByRole("link", { name: "Nova transferência" })
    ).toBeVisible()
  })
})

describe("Nova transferência", () => {
  it("sends the labels read from Natal to Janduís (phone)", async () => {
    const { session, natal } = stocked()
    const [first = "", second = ""] = natal
    const app = openInventory("/estoque/transferencias/nova", "phone", session)
    await app.user.selectOptions(
      await screen.findByRole("combobox", { name: "Sai de" }),
      "Natal"
    )
    // The only other store is the destination: nothing to pick.
    expect(screen.queryByRole("combobox", { name: "Vai para" })).toBeNull()

    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", `SS1:${first}`)
    await typeInScanner(app.user, "Ler etiquetas", first)
    await typeInScanner(app.user, "Ler etiquetas", withWrongCheck(second))
    const scanner = screen.getByRole("dialog", { name: "Ler etiquetas" })
    expect(
      within(scanner).getByText(
        `Código de etiqueta inválido: ${withWrongCheck(second)}. Leia de novo.`
      )
    ).toBeVisible()
    await typeInScanner(app.user, "Ler etiquetas", second)
    expect(within(scanner).getByText("2 unidades na lista")).toBeVisible()
    await closeScanner(app.user, "Ler etiquetas")
    await app.user.click(
      await screen.findByRole("button", { name: "Transferir 2 unidades" })
    )

    expect(await findToast("Transferência criada: 2 unidades")).toBeVisible()
    expect(
      await screen.findByRole("heading", { name: "Natal → Janduís" })
    ).toBeVisible()
    expect(
      within(screen.getByRole("list", { name: "A caminho" })).getAllByRole(
        "listitem"
      )
    ).toHaveLength(2)
    expect(
      session.inventory.requestsTo("createTransfer")[0]?.body
    ).toMatchObject({
      from_store_id: "store-natal",
      to_store_id: "store-janduis",
      unit_codes: [first, second],
    })
    expect(session.inventory.unitCodes(undefined, "in_transit")).toHaveLength(2)
  })

  it("keeps the draft and its key across a reload after a lost answer (desktop)", async () => {
    const { session, natal } = stocked()
    const [first = ""] = natal
    session.inventory.failWith("createTransfer", "network")
    const app = openInventory(
      "/estoque/transferencias/nova",
      "desktop",
      session
    )
    await pickOption(app.user, "desktop", "Sai de", "Natal")
    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", first)
    await app.user.keyboard("{Escape}")
    await app.user.click(
      await screen.findByRole("button", { name: "Transferir 1 unidade" })
    )
    await screen.findByText(
      /Não deu para confirmar se a transferência foi criada/
    )
    cleanup()
    session.inventory.recover("createTransfer")

    const again = openInventory(
      "/estoque/transferencias/nova",
      "desktop",
      session
    )
    expect(await screen.findByText(first)).toBeVisible()
    expect(
      screen.queryByRole("button", { name: `Tirar ${first} da lista` })
    ).toBeNull()
    await again.user.click(
      screen.getByRole("button", { name: "Tentar de novo" })
    )

    expect(await findToast("Transferência criada: 1 unidade")).toBeVisible()
    const [lost, retry] = sentKeys(session.inventory, "createTransfer")
    expect(retry).toBe(lost)
    expect(session.inventory.store.transfers).toHaveLength(1)
  })

  it("replays a lost answer with the same key: one transfer", async () => {
    const { session, natal } = stocked()
    session.inventory.failWith("createTransfer", "lost-response")
    const app = openInventory(
      "/estoque/transferencias/nova",
      "desktop",
      session
    )
    await pickOption(app.user, "desktop", "Sai de", "Natal")
    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", natal[0] ?? "")
    await app.user.keyboard("{Escape}")
    await app.user.click(
      await screen.findByRole("button", { name: "Transferir 1 unidade" })
    )

    await app.user.click(
      await screen.findByRole("button", { name: "Tentar de novo" })
    )

    expect(await findToast("Transferência criada: 1 unidade")).toBeVisible()
    expect(session.inventory.store.transfers).toHaveLength(1)
  })

  it("marks a unit of another store and sends nothing until it's out (phone)", async () => {
    const { session, natal, janduis } = stocked()
    const app = openInventory("/estoque/transferencias/nova", "phone", session)
    await app.user.selectOptions(
      await screen.findByRole("combobox", { name: "Sai de" }),
      "Natal"
    )
    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", natal[0] ?? "")
    await typeInScanner(app.user, "Ler etiquetas", janduis[0] ?? "")
    await closeScanner(app.user, "Ler etiquetas")

    expect(await screen.findByText("Está em outra loja")).toBeVisible()
    await app.user.click(
      screen.getByRole("button", { name: "Transferir 2 unidades" })
    )
    expect(session.inventory.requestsTo("createTransfer")).toHaveLength(0)

    await app.user.click(
      screen.getByRole("button", { name: `Tirar ${janduis[0] ?? ""} da lista` })
    )
    await app.user.click(
      screen.getByRole("button", { name: "Transferir 1 unidade" })
    )
    expect(await findToast("Transferência criada: 1 unidade")).toBeVisible()
  })

  it("says the API's refusal on the unit it names, with a new key next time", async () => {
    const { session, natal } = stocked()
    const [code = ""] = natal
    session.inventory.failWith("createTransfer", {
      status: 409,
      detail: `unit ${code} can't be transferred: already sold`,
    })
    const app = openInventory(
      "/estoque/transferencias/nova",
      "desktop",
      session
    )
    await pickOption(app.user, "desktop", "Sai de", "Natal")
    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", code)
    await app.user.keyboard("{Escape}")
    await app.user.click(
      await screen.findByRole("button", { name: "Transferir 1 unidade" })
    )

    expect(
      await screen.findByText(
        `A unidade ${code} não pode sair (já vendida). Tire-a da lista e tente de novo.`
      )
    ).toBeVisible()
    expect(screen.getByText("Já vendida")).toBeVisible()
    session.inventory.recover("createTransfer")
    // Marked: nothing goes until it's out of the list (here, read again).
    await app.user.click(
      screen.getByRole("button", { name: "Transferir 1 unidade" })
    )
    expect(session.inventory.requestsTo("createTransfer")).toHaveLength(1)
    await app.user.click(
      screen.getByRole("button", { name: `Tirar ${code} da lista` })
    )
    await app.user.click(screen.getByRole("button", { name: "Ler etiquetas" }))
    await typeInScanner(app.user, "Ler etiquetas", code)
    await app.user.keyboard("{Escape}")
    await app.user.click(
      await screen.findByRole("button", { name: "Transferir 1 unidade" })
    )
    await findToast("Transferência criada: 1 unidade")
    const [first, second] = sentKeys(session.inventory, "createTransfer")
    expect(second).not.toBe(first)
  })
})

/** A transfer Natal → Janduís with two units; Ana works only at `side`. */
function openTransfer(side: "Natal" | "Janduís") {
  const { session, natal, janduis } = stocked({
    owner: false,
    memberOf: [side],
    permissions: ["stock.manage"],
  })
  const sent = [natal[0] ?? "", natal[1] ?? ""]
  session.inventory.withTransfer({
    id: "t-1",
    from: "Natal",
    to: "Janduís",
    codes: sent,
  })
  return { session, sent, janduis }
}

describe("Receber unidades", () => {
  it("confirms each label in place and says which isn't part of it (phone)", async () => {
    const { session, sent, janduis } = openTransfer("Janduís")
    const [first = ""] = sent
    const app = openInventory("/estoque/transferencias/t-1", "phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Receber unidades" })
    )

    await typeInScanner(app.user, "Receber unidades", first)
    const scanner = screen.getByRole("dialog", { name: "Receber unidades" })
    expect(
      await within(scanner).findByText(`${first} recebida · Kaiak · 25 ml`)
    ).toBeVisible()
    expect(within(scanner).getByText("1 de 2 recebidas")).toBeVisible()
    await typeInScanner(app.user, "Receber unidades", janduis[0] ?? "")
    await within(scanner).findByText(/não faz parte desta transferência/)
    await closeScanner(app.user, "Receber unidades")

    const received = await screen.findByRole("list", { name: "Recebidas" })
    expect(within(received).getByText(first)).toBeVisible()
    const problems = screen.getByRole("list", { name: "Leituras com problema" })
    expect(within(problems).getByText(janduis[0] ?? "")).toBeVisible()
    expect(session.inventory.unitCodes("Janduís")).toContain(first)
  })

  it("retries a read that got no answer (desktop)", async () => {
    const { session, sent } = openTransfer("Janduís")
    const [first = ""] = sent
    session.inventory.failWith("receiveTransfer", "network")
    const app = openInventory("/estoque/transferencias/t-1", "desktop", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Receber unidades" })
    )
    await typeInScanner(app.user, "Receber unidades", first)
    await screen.findAllByText(/Não deu para confirmar a chegada/)
    await app.user.keyboard("{Escape}")
    session.inventory.recover("receiveTransfer")

    await app.user.click(
      await screen.findByRole("button", { name: `Tentar ${first} de novo` })
    )

    const received = await screen.findByRole("list", { name: "Recebidas" })
    expect(within(received).getByText(first)).toBeVisible()
    expect(
      screen.queryByRole("list", { name: "Leituras com problema" })
    ).toBeNull()
  })

  it("leaves receiving to the destination's people", async () => {
    const { session } = openTransfer("Natal")
    openInventory("/estoque/transferencias/t-1", "phone", session)

    expect(
      await screen.findByText(/Quem está em Janduís confirma a chegada/)
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Receber unidades" })
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Concluir transferência" })
    ).toBeNull()
  })
})

describe("Concluir transferência", () => {
  it("asks what happened to the units still on their way, focused on Cancelar (desktop)", async () => {
    const { session, sent } = openTransfer("Janduís")
    const app = openInventory("/estoque/transferencias/t-1", "desktop", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Concluir transferência" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Concluir transferência?",
    })
    // Base UI moves the initial focus after the dialog opens.
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Cancelar" })
      ).toHaveFocus()
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Concluir transferência" })
    )
    expect(
      within(dialog).getByText(
        "Escolha o que aconteceu com as unidades que não chegaram."
      )
    ).toBeVisible()
    expect(session.inventory.requestsTo("completeTransfer")).toHaveLength(0)

    await app.user.click(
      within(dialog).getByRole("button", { name: "Foram perdidas" })
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Concluir transferência" })
    )

    expect(await findToast("Transferência concluída")).toBeVisible()
    expect(await screen.findByRole("list", { name: "Perdidas" })).toBeVisible()
    expect(session.inventory.requestsTo("completeTransfer")[0]?.body).toEqual({
      missing: "lost",
    })
    expect(session.inventory.unitCodes("Natal", "written_off")).toEqual(
      sent.toSorted()
    )
  })

  it("sends the units back to the origin (phone)", async () => {
    const { session, sent } = openTransfer("Janduís")
    const app = openInventory("/estoque/transferencias/t-1", "phone", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Concluir transferência" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Concluir transferência?",
    })
    await app.user.click(
      within(dialog).getByRole("button", {
        name: "Voltam para a loja de origem",
      })
    )
    expect(
      within(dialog).getByText("Entram de novo no estoque de Natal.")
    ).toBeVisible()
    await app.user.click(
      within(dialog).getByRole("button", { name: "Concluir transferência" })
    )

    expect(await findToast("Transferência concluída")).toBeVisible()
    expect(
      await screen.findByRole("list", { name: "Devolvidas à origem" })
    ).toBeVisible()
    for (const code of sent)
      expect(session.inventory.unitCodes("Natal")).toContain(code)
  })

  it("reads 'already completed' after a lost answer as done", async () => {
    const { session } = openTransfer("Janduís")
    session.inventory.failWith("completeTransfer", "lost-response")
    const app = openInventory("/estoque/transferencias/t-1", "desktop", session)
    await app.user.click(
      await screen.findByRole("button", { name: "Concluir transferência" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Concluir transferência?",
    })
    await app.user.click(
      within(dialog).getByRole("button", { name: "Foram perdidas" })
    )
    await app.user.click(
      within(dialog).getByRole("button", { name: "Concluir transferência" })
    )
    await within(dialog).findByText(
      /Não deu para confirmar se a transferência foi concluída/
    )

    await app.user.click(
      within(dialog).getByRole("button", { name: "Concluir transferência" })
    )

    expect(await findToast("Transferência concluída")).toBeVisible()
    await waitFor(() =>
      expect(session.inventory.requestsTo("completeTransfer")).toHaveLength(2)
    )
  })
})
