import { screen, waitFor, within } from "@testing-library/react"
import { expect, it } from "vitest"

import { chooseAction, ownerSession } from "@/testing/access-fixtures"
import { renderApp } from "@/testing/render-app"

it("forgets a new temporary password everywhere once closed", async () => {
  const { auth, access } = ownerSession()
  const app = renderApp("/conta/usuarios", { api: auth, access })

  await chooseAction(app.user, "phone", "Ações de Bia Lima", "Gerar nova senha")
  await app.user.click(
    await screen.findByRole("button", { name: "Gerar nova senha" })
  )
  const done = await screen.findByRole("dialog", { name: "Nova senha gerada" })
  const [password] = access.issuedPasswords
  if (!password) throw new Error("the fake issued no password")
  await app.user.click(within(done).getByRole("button", { name: "Concluir" }))

  await waitFor(() =>
    expect(screen.queryByText(password)).not.toBeInTheDocument()
  )
  const cached = () =>
    JSON.stringify(
      app.queryClient
        .getMutationCache()
        .getAll()
        .map((m) => m.state.data)
    )
  await waitFor(() => expect(cached()).not.toContain(password))
})
