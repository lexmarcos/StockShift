import { act, renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import {
  COARSE_POINTER_QUERY,
  COMPACT_VIEWPORT_QUERY,
  useCoarsePointer,
  useCompactViewport,
} from "@/hooks/use-device-traits"
import { FakeMediaQueries } from "@/testing/fake-media-queries"

describe("useCoarsePointer", () => {
  it("follows the pointer query, including live changes", () => {
    const media = FakeMediaQueries.install({ [COARSE_POINTER_QUERY]: true })
    const { result } = renderHook(() => useCoarsePointer())
    expect(result.current).toBe(true)

    act(() => media.set(COARSE_POINTER_QUERY, false))

    expect(result.current).toBe(false)
  })
})

describe("useCompactViewport", () => {
  it("is false on wide viewports", () => {
    FakeMediaQueries.install({ [COMPACT_VIEWPORT_QUERY]: false })
    const { result } = renderHook(() => useCompactViewport())
    expect(result.current).toBe(false)
  })

  it("flips to true when the viewport shrinks", () => {
    const media = FakeMediaQueries.install({ [COMPACT_VIEWPORT_QUERY]: false })
    const { result } = renderHook(() => useCompactViewport())

    act(() => media.set(COMPACT_VIEWPORT_QUERY, true))

    expect(result.current).toBe(true)
  })
})
