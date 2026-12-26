import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { createMemoryRouter, Link, RouterProvider } from "react-router"
import { describe, expect, it } from "vitest"

import { cameFrom, useComingFrom, useWayBack } from "./use-way-back"

function List() {
  const state = useComingFrom("Fiado")
  return (
    <>
      <Link to="/cliente" state={state}>
        Maria
      </Link>
      <Link to="/cliente">Sem origem</Link>
    </>
  )
}

function Customer() {
  const { to, label, onClick } = useWayBack({
    to: "/clientes",
    label: "Clientes",
  })
  return (
    <Link to={to} onClick={onClick}>
      Voltar: {label}
    </Link>
  )
}

function open(entries: string[]) {
  const router = createMemoryRouter(
    [
      { path: "/fiado", Component: List },
      { path: "/cliente", Component: Customer },
      { path: "/clientes", element: "Todos" },
    ],
    { initialEntries: entries }
  )
  render(<RouterProvider router={router} />)
  return { router, user: userEvent.setup() }
}

describe("useWayBack", () => {
  it("steps back to the list she came from, filters kept", async () => {
    const { router, user } = open(["/fiado?lojas=todas"])
    const list = router.state.location.key
    await user.click(screen.getByRole("link", { name: "Maria" }))
    const back = await screen.findByRole("link", { name: "Voltar: Fiado" })
    expect(back).toHaveAttribute("href", "/fiado?lojas=todas")

    await user.click(back)
    await screen.findByRole("link", { name: "Maria" })
    // The same history entry, not a new visit: its scroll is the browser's.
    expect(router.state.location.key).toBe(list)
    expect(router.state.historyAction).toBe("POP")
  })

  it("goes to the page above when nothing says where she came from", async () => {
    const { router, user } = open(["/fiado"])
    await user.click(screen.getByRole("link", { name: "Sem origem" }))
    await user.click(
      await screen.findByRole("link", { name: "Voltar: Clientes" })
    )
    expect(router.state.location.pathname).toBe("/clientes")
  })
})

describe("cameFrom", () => {
  it("reads only a whole origin", () => {
    const origin = { to: "/fiado", label: "Fiado" }
    expect(cameFrom({ cameFrom: origin, entryScan: "start" })).toEqual(origin)
  })

  it.each([
    null,
    "fiado",
    {},
    { cameFrom: null },
    { cameFrom: { to: "/fiado" } },
    { cameFrom: { to: 1, label: "Fiado" } },
  ])("ignores %j", (state) => {
    expect(cameFrom(state)).toBeNull()
  })
})
