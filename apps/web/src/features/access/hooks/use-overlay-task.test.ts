import { act, renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { useOverlayTask } from "./use-overlay-task"

describe("useOverlayTask", () => {
  it("opens a task and drops it only once the overlay finished closing", () => {
    const { result } = renderHook(() => useOverlayTask<string>())

    act(() => result.current.start("edit"))
    expect(result.current.task).toBe("edit")
    expect(result.current.overlay.open).toBe(true)

    act(() => result.current.overlay.onOpenChange(false))
    expect(result.current.task).toBe("edit")

    act(() => result.current.overlay.onClosed())
    expect(result.current.task).toBeNull()
  })

  it("gives every start a new key, even before the last close ended", () => {
    const { result } = renderHook(() => useOverlayTask<string>())

    act(() => result.current.start("create"))
    const first = result.current.key
    act(() => result.current.overlay.onOpenChange(false))
    act(() => result.current.start("create"))

    expect(result.current.key).not.toBe(first)
  })
})
