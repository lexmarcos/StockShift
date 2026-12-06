import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { ActionMenu } from "@/components/action-menu/action-menu"
import { COARSE_POINTER_QUERY } from "@/hooks/use-device-traits"
import { FakeMediaQueries } from "@/testing/fake-media-queries"

function renderMenu() {
  const onEdit = vi.fn()
  render(
    <ActionMenu
      label="Ações do produto"
      actions={[
        { id: "edit", label: "Editar", onSelect: onEdit },
        {
          id: "delete",
          label: "Excluir",
          destructive: true,
          onSelect: vi.fn(),
        },
      ]}
    />
  )
  return onEdit
}

describe("ActionMenu on touch devices", () => {
  it("opens a bottom action sheet with large buttons and Cancelar", async () => {
    FakeMediaQueries.install({ [COARSE_POINTER_QUERY]: true })
    const onEdit = renderMenu()

    await userEvent.click(
      screen.getByRole("button", { name: "Ações do produto" })
    )
    expect(
      await screen.findByRole("button", { name: "Cancelar" })
    ).toBeVisible()
    await userEvent.click(screen.getByRole("button", { name: "Editar" }))

    expect(onEdit).toHaveBeenCalledOnce()
    expect(screen.queryByRole("menu")).toBeNull()
  })
})

describe("ActionMenu with a mouse", () => {
  it("opens a dropdown menu with menu items", async () => {
    FakeMediaQueries.install({ [COARSE_POINTER_QUERY]: false })
    const onEdit = renderMenu()

    await userEvent.click(
      screen.getByRole("button", { name: "Ações do produto" })
    )
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Editar" })
    )

    expect(onEdit).toHaveBeenCalledOnce()
    expect(screen.queryByRole("button", { name: "Cancelar" })).toBeNull()
  })
})
