import { cleanup, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import {
  loadEntryDraft,
  newEntryDraft,
  saveEntryDraft,
  type DraftItem,
  type EntryDraft,
} from "@/features/inventory/utils/entry-draft"
import {
  loadTransferDraft,
  newTransferDraft,
  saveTransferDraft,
} from "@/features/inventory/utils/transfer-draft"
import { findToast, queryToasts } from "@/testing/find-toast"
import {
  ANA_ID,
  inventorySession,
  openInventory,
  preloadInventoryRoutes,
  sentKeys,
  STORE,
  type InventorySession,
} from "@/testing/inventory-fixtures"
import { preloadLabelChunks } from "@/testing/preload-label-chunks"

// An entry or a transfer on its way when nobody is looking: a reload, a
// closed screen, a key that had already recorded another one (the sale's
// fault of 2026-12-27; `sales-sending-routes.test.tsx`).

beforeAll(async () => {
  await Promise.all([preloadInventoryRoutes(), preloadLabelChunks()])
})

type App = ReturnType<typeof openInventory>

const ENTRY = "/estoque/entrada"
const TRANSFER = "/estoque/transferencias/nova"
const ENTRY_UNCERTAIN = "Não deu para confirmar se a entrada foi registrada"

async function press(app: App, name: string | RegExp) {
  await app.user.click(await screen.findByRole("button", { name }))
}

/** Leaves by the app's own back link: the page isn't reloaded. */
async function leave(app: App, name: string) {
  const [back] = screen.getAllByRole("link", { name })
  if (!back) throw new Error(`no way back to ${name}`)
  await app.user.click(back)
}

function line(
  session: InventorySession,
  variantId: string,
  quantity: number
): DraftItem {
  const variant = session.inventory.store.variant(variantId)
  if (!variant) throw new Error(`no variant ${variantId}`)
  return {
    id: `line-${variantId}`,
    variant: variant.ref,
    lotCode: "",
    expiry: "",
    quantity,
    cost: "10,00",
  }
}

function saveEntry(items: DraftItem[], more: Partial<EntryDraft> = {}) {
  const draft = { ...newEntryDraft(), storeId: STORE.natal, items, ...more }
  saveEntryDraft(window.localStorage, ANA_ID, draft)
  return draft
}

const savedEntry = () => loadEntryDraft(window.localStorage, ANA_ID)
const savedTransfer = () => loadTransferDraft(window.localStorage, ANA_ID)

/** What each entry recorded: `[variant, units]` per line. */
function entered(session: InventorySession): Array<Array<[string, number]>> {
  return session.inventory.store.entries.map((entry) =>
    entry.items.map((item) => [item.variant.id, item.quantity])
  )
}

async function register(app: App) {
  await press(app, /^Revisar entrada/)
  await press(app, "Registrar entrada")
}

describe("an entry on its way", () => {
  it("is locked on the device before the request goes out, so a reload can only send it again", async () => {
    const session = inventorySession()
    const draft = saveEntry([line(session, "v-kaiak-25", 2)])
    const answer = session.inventory.hold("createEntry")
    session.inventory.failWith("createEntry", "lost-response")
    const app = openInventory(ENTRY, "phone", session)
    await register(app)

    await waitFor(() =>
      expect(session.inventory.requestsTo("createEntry")).toHaveLength(1)
    )
    expect(savedEntry()).toMatchObject({
      uncertain: true,
      idempotencyKey: draft.idempotencyKey,
    })
    expect(
      screen.getByRole("button", { name: "Registrando entrada" })
    ).toBeDisabled()
    expect(screen.queryByText(ENTRY_UNCERTAIN)).toBeNull()
    expect(screen.queryByRole("button", { name: "Voltar e editar" })).toBeNull()
    cleanup()

    const again = openInventory(ENTRY, "phone", session)
    expect(await screen.findByText(ENTRY_UNCERTAIN)).toBeVisible()
    expect(screen.queryByRole("button", { name: "Voltar e editar" })).toBeNull()
    answer()
    await waitFor(() => expect(entered(session)).toHaveLength(1))
    await press(again, "Tentar de novo")

    await screen.findByRole("dialog", { name: "Imprimir etiquetas" })
    const [first, retry] = session.inventory
      .requestsTo("createEntry")
      .map((request) => request.body)
    expect(retry).toEqual(first)
    expect(entered(session)).toEqual([[["v-kaiak-25", 2]]])
    expect(savedEntry()).toMatchObject({ uncertain: false, items: [] })
  })

  it("settles when she left the screen: she hears of it, with the way to the labels, and the next is another", async () => {
    const session = inventorySession()
    const missed = { code: "4006381333931", reads: 2, lookupFailed: false }
    saveEntry([line(session, "v-kaiak-25", 2)], { missedCodes: [missed] })
    const answer = session.inventory.hold("createEntry")
    const app = openInventory(ENTRY, "phone", session)
    await register(app)
    await leave(app, "Estoque")
    await screen.findByRole("heading", { level: 1, name: "Estoque" })
    answer()

    expect(await findToast("Entrada registrada: 2 unidades")).toBeVisible()
    expect(app.router.state.location.pathname).toBe("/estoque")
    const next = savedEntry()
    expect(next).toMatchObject({
      uncertain: false,
      items: [],
      missedCodes: [missed],
    })
    await press(app, "Ver etiquetas")
    await screen.findByRole("dialog", { name: "Imprimir etiquetas" })
    cleanup()

    saveEntryDraft(window.localStorage, ANA_ID, {
      ...next,
      items: [line(session, "v-sab", 1)],
    })
    await register(openInventory(ENTRY, "phone", session))
    await screen.findByRole("dialog", { name: "Imprimir etiquetas" })
    expect(entered(session)).toEqual([[["v-kaiak-25", 2]], [["v-sab", 1]]])
  })

  it("is still on its way when she comes back before the answer, and locked if it fails meanwhile", async () => {
    const session = inventorySession()
    saveEntry([line(session, "v-kaiak-25", 2)])
    const answer = session.inventory.hold("createEntry")
    session.inventory.failWith("createEntry", "network")
    const app = openInventory(ENTRY, "phone", session)
    await register(app)
    await leave(app, "Estoque")
    await app.user.click(
      await screen.findByRole("link", { name: "Dar entrada" })
    )
    expect(
      await screen.findByRole("button", { name: "Registrando entrada" })
    ).toBeDisabled()
    answer()

    expect(await screen.findByText(ENTRY_UNCERTAIN)).toBeVisible()
    expect(
      await findToast(
        "Não deu para confirmar a entrada. Abra “Dar entrada” e toque em “Tentar de novo”."
      )
    ).toBeVisible()
    session.inventory.recover("createEntry")
    await press(app, "Tentar de novo")
    await screen.findByRole("dialog", { name: "Imprimir etiquetas" })
    expect(new Set(sentKeys(session.inventory, "createEntry")).size).toBe(1)
    expect(entered(session)).toHaveLength(1)
  })

  it("keeps the store she picked for an empty entry when she comes back to the app", async () => {
    const session = inventorySession()
    const app = openInventory(ENTRY, "phone", session)
    const picker = await screen.findByRole("combobox", {
      name: "Loja que recebeu",
    })
    await app.user.selectOptions(picker, "Janduís")
    document.dispatchEvent(new Event("visibilitychange"))
    expect(picker).toHaveValue(STORE.janduis)
  })
})

/** A draft an older version left open with the key of an entry already recorded. */
function openWithUsedKey(session: InventorySession, items: DraftItem[]) {
  session.inventory.withStock({
    store: "Natal",
    variantId: "v-kaiak-25",
    quantity: 3,
  })
  const [key] = session.inventory.store.entryKeys.keys()
  return saveEntry(items, { idempotencyKey: key ?? "" })
}

const APIS: Array<[string, boolean]> = [
  ["refused by the API", false],
  ["answered with the other one by an API from before the rule", true],
]

const EARLIER_ENTRY =
  "Uma entrada anterior de 3 unidades já tinha sido registrada, e o app não tinha avisado."

describe.each(APIS)(
  "a key that had already recorded another entry, %s",
  (_, oldApi) => {
    it("says so, with the way to its labels, and records what is here with a new key", async () => {
      const session = inventorySession()
      openWithUsedKey(session, [line(session, "v-sab", 2)])
      if (oldApi) session.inventory.ignoringOtherRequests()
      await register(openInventory(ENTRY, "phone", session))

      const notice = await screen.findByRole("region", { name: EARLIER_ENTRY })
      expect(notice).toHaveFocus()
      expect(notice).toHaveTextContent(/ainda não entrou/)
      const [first] = session.inventory.store.entries
      expect(
        within(notice).getByRole("link", { name: "Ver entrada e etiquetas" })
      ).toHaveAttribute("href", `/estoque/entradas/${first?.id}`)
      expect(queryToasts("Entrada registrada: 3 unidades")).toEqual([])
      expect(entered(session)).toHaveLength(1)

      // The notice outlives a reload.
      cleanup()
      const again = openInventory(ENTRY, "phone", session)
      await screen.findByRole("region", { name: EARLIER_ENTRY })
      await register(again)
      await screen.findByRole("dialog", { name: "Imprimir etiquetas" })
      expect(entered(session)).toEqual([[["v-kaiak-25", 3]], [["v-sab", 2]]])
      const [used, fresh] = sentKeys(session.inventory, "createEntry")
      expect(fresh).not.toBe(used)
      expect(savedEntry().earlier).toBeUndefined()
    })

    it.each([
      ["Já entraram, tirar daqui", 2],
      ["São outras, manter", 5],
    ])(
      "sends nothing before she says what repeats: %s",
      async (answer, units) => {
        const session = inventorySession()
        openWithUsedKey(session, [line(session, "v-kaiak-25", 5)])
        if (oldApi) session.inventory.ignoringOtherRequests()
        const app = openInventory(ENTRY, "phone", session)
        await register(app)
        const notice = await screen.findByRole("region", {
          name: EARLIER_ENTRY,
        })
        expect(
          within(notice).getByText("Kaiak · 25 ml: 3 unidades")
        ).toBeVisible()
        await press(app, "Registrar entrada")
        expect(notice).toHaveFocus()
        expect(session.inventory.requestsTo("createEntry")).toHaveLength(1)

        await press(app, answer)
        await press(app, "Registrar entrada")
        await screen.findByRole("dialog", { name: "Imprimir etiquetas" })
        expect(entered(session)).toEqual([
          [["v-kaiak-25", 3]],
          [["v-kaiak-25", units]],
        ])
      }
    )

    it("leaves nothing to record when it had recorded them all, once she says so", async () => {
      const session = inventorySession()
      openWithUsedKey(session, [line(session, "v-kaiak-25", 2)])
      if (oldApi) session.inventory.ignoringOtherRequests()
      const app = openInventory(ENTRY, "phone", session)
      await register(app)
      await press(app, "Já entraram, tirar daqui")
      expect(
        await screen.findByText(
          "Não falta dar entrada em nenhum item desta tela."
        )
      ).toBeVisible()
      await press(app, "Entendi")
      expect(screen.queryByRole("region", { name: EARLIER_ENTRY })).toBeNull()
      expect(savedEntry()).toMatchObject({ items: [] })
      expect(savedEntry().earlier).toBeUndefined()
      expect(entered(session)).toHaveLength(1)
    })
  }
)

function stocked() {
  const session = inventorySession()
  session.inventory.withStock({
    store: "Natal",
    variantId: "v-kaiak-25",
    quantity: 3,
  })
  const [a = "", b = "", c = ""] = session.inventory.unitCodes("Natal")
  return { session, codes: [a, b, c] as const }
}

function saveTransfer(codes: string[], key?: string) {
  const draft = {
    ...newTransferDraft(),
    fromStoreId: STORE.natal,
    toStoreId: STORE.janduis,
    codes,
    ...(key && { idempotencyKey: key }),
  }
  saveTransferDraft(window.localStorage, ANA_ID, draft)
  return draft
}

function transferred(session: InventorySession): string[][] {
  return session.inventory.store.transfers.map((transfer) =>
    transfer.lines.map((each) => each.code)
  )
}

describe("a transfer on its way", () => {
  it("is locked on the device before the request goes out, so a reload can only send it again", async () => {
    const { session, codes } = stocked()
    const draft = saveTransfer([codes[0]])
    const answer = session.inventory.hold("createTransfer")
    session.inventory.failWith("createTransfer", "lost-response")
    const app = openInventory(TRANSFER, "phone", session)
    await press(app, "Transferir 1 unidade")
    await waitFor(() =>
      expect(session.inventory.requestsTo("createTransfer")).toHaveLength(1)
    )
    expect(savedTransfer()).toMatchObject({
      uncertain: true,
      idempotencyKey: draft.idempotencyKey,
    })
    expect(screen.queryByRole("button", { name: "Ler etiquetas" })).toBeNull()
    expect(screen.queryByText(/Não deu para confirmar/)).toBeNull()
    cleanup()

    const again = openInventory(TRANSFER, "phone", session)
    expect(
      await screen.findByText(/Não deu para confirmar se a transferência/)
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Ler etiquetas" })).toBeNull()
    answer()
    await waitFor(() => expect(transferred(session)).toHaveLength(1))
    await press(again, "Tentar de novo")
    expect(await findToast("Transferência criada: 1 unidade")).toBeVisible()
    expect(transferred(session)).toEqual([[codes[0]]])
    expect(savedTransfer()).toMatchObject({ uncertain: false, codes: [] })
  })

  it("settles when she left the screen: she hears of it, and the next is another", async () => {
    const { session, codes } = stocked()
    saveTransfer([codes[0]])
    const answer = session.inventory.hold("createTransfer")
    const app = openInventory(TRANSFER, "phone", session)
    await press(app, "Transferir 1 unidade")
    await leave(app, "Transferências")
    await screen.findByRole("heading", { level: 1, name: "Transferências" })
    answer()

    expect(await findToast("Transferência criada: 1 unidade")).toBeVisible()
    expect(app.router.state.location.pathname).toBe("/estoque/transferencias")
    cleanup()
    saveTransfer([codes[1]], savedTransfer().idempotencyKey)
    await press(
      openInventory(TRANSFER, "phone", session),
      "Transferir 1 unidade"
    )
    await waitFor(() =>
      expect(transferred(session)).toEqual([[codes[0]], [codes[1]]])
    )
  })
})

describe.each(APIS)(
  "a key that had already made another transfer, %s",
  (_, oldApi) => {
    it("shows it, takes off what went in it and transfers the rest with a new key", async () => {
      const { session, codes } = stocked()
      session.inventory.withTransfer({
        id: "t-first",
        from: "Natal",
        to: "Janduís",
        codes: [codes[0]],
      })
      const [made] = session.inventory.store.transfers
      saveTransfer([codes[0], codes[1]], made?.key)
      if (oldApi) session.inventory.ignoringOtherRequests()
      const app = openInventory(TRANSFER, "phone", session)
      // Unmarked rows: the units' state may not have loaded, as offline.
      session.inventory.failWith("unit", "network")
      await press(app, /^Transferir/)

      const notice = await screen.findByRole("region", {
        name: "Uma transferência anterior de 1 unidade já tinha sido criada, e o app não tinha avisado.",
      })
      expect(notice).toHaveTextContent(
        "1 unidade desta lista já foi nela e saiu daqui."
      )
      expect(
        within(notice).getByRole("link", { name: "Ver transferência criada" })
      ).toHaveAttribute("href", "/estoque/transferencias/t-first")
      expect(savedTransfer().codes).toEqual([codes[1]])
      await press(app, "Transferir 1 unidade")
      expect(await findToast("Transferência criada: 1 unidade")).toBeVisible()
      expect(transferred(session)).toEqual([[codes[0]], [codes[1]]])
      const [used, fresh] = sentKeys(session.inventory, "createTransfer")
      expect(fresh).not.toBe(used)
    })
  }
)
