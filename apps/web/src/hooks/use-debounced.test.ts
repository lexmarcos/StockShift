import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useDebounced } from "./use-debounced"

describe("useDebounced", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it("gives the text only after it stops changing", () => {
    const { result, rerender } = renderHook(
      (props: { text: string }) => useDebounced(props.text),
      { initialProps: { text: "" } }
    )

    rerender({ text: "Kai" })
    act(() => void vi.advanceTimersByTime(200))
    rerender({ text: "Kaiak" })
    act(() => void vi.advanceTimersByTime(200))
    expect(result.current).toBe("")

    act(() => void vi.advanceTimersByTime(100))
    expect(result.current).toBe("Kaiak")
  })
})
