import { act, renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import {
  readCurrentStoreId,
  resolveCurrentStore,
  saveCurrentStoreId,
  useCurrentStoreState,
} from "@/lib/current-store"
import { currentStoreKey } from "@/lib/current-store-memory"
import type { KeyValueStorage } from "@/lib/device-storage"
import type { Store } from "@/types/api"

/** In-memory `localStorage` stand-in. */
class MemoryStorage implements KeyValueStorage {
  readonly items = new Map<string, string>()
  getItem(key: string): string | null {
    return this.items.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value)
  }
  removeItem(key: string): void {
    this.items.delete(key)
  }
}

function store(id: string, archived = false): Store {
  return { id, name: id, archived, unit_count: 0 }
}

const NATAL = store("natal")
const JANDUIS = store("janduis")

describe("resolveCurrentStore", () => {
  it("keeps the remembered store while it's in use", () => {
    expect(resolveCurrentStore("janduis", [NATAL, JANDUIS])).toEqual({
      kind: "chosen",
      store: JANDUIS,
    })
  })

  it("asks with two or more and nothing (or something stale) remembered", () => {
    expect(resolveCurrentStore(null, [NATAL, JANDUIS])).toEqual({
      kind: "choose",
    })
    expect(resolveCurrentStore("gone", [NATAL, JANDUIS])).toEqual({
      kind: "choose",
    })
    expect(
      resolveCurrentStore("natal", [store("natal", true), JANDUIS, store("c")])
    ).toEqual({ kind: "choose" })
  })

  it("takes an only store in use without asking", () => {
    expect(resolveCurrentStore(null, [NATAL])).toEqual({
      kind: "chosen",
      store: NATAL,
    })
    expect(
      resolveCurrentStore("janduis", [store("janduis", true), NATAL])
    ).toEqual({ kind: "chosen", store: NATAL })
  })

  it("has none without a store in use", () => {
    expect(resolveCurrentStore(null, [])).toEqual({ kind: "none" })
    expect(resolveCurrentStore("natal", [store("natal", true)])).toEqual({
      kind: "none",
    })
  })
})

describe("useCurrentStoreState", () => {
  it("remembers per person: another user starts without it", () => {
    const storage = new MemoryStorage()
    saveCurrentStoreId(storage, "ana", "janduis")

    const ana = renderHook(() =>
      useCurrentStoreState("ana", [NATAL, JANDUIS], storage)
    )
    const bia = renderHook(() =>
      useCurrentStoreState("bia", [NATAL, JANDUIS], storage)
    )

    expect(ana.result.current.state).toEqual({
      kind: "chosen",
      store: JANDUIS,
    })
    expect(bia.result.current.state).toEqual({ kind: "choose" })
    act(() => bia.result.current.choose("natal"))
    expect(readCurrentStoreId(storage, "bia")).toBe("natal")
    expect(readCurrentStoreId(storage, "ana")).toBe("janduis")
  })

  it("remembers an only store, so a second one later doesn't ask", () => {
    const storage = new MemoryStorage()
    const hook = renderHook(
      ({ stores }) => useCurrentStoreState("ana", stores, storage),
      { initialProps: { stores: [NATAL] } }
    )
    expect(readCurrentStoreId(storage, "ana")).toBe("natal")

    hook.rerender({ stores: [NATAL, JANDUIS] })

    expect(hook.result.current.state).toEqual({
      kind: "chosen",
      store: NATAL,
    })
  })

  it("forgets a store that is no longer hers", () => {
    const storage = new MemoryStorage()
    saveCurrentStoreId(storage, "ana", "gone")

    const hook = renderHook(() =>
      useCurrentStoreState("ana", [NATAL, JANDUIS], storage)
    )

    expect(hook.result.current.state).toEqual({ kind: "choose" })
    expect(storage.items.has(currentStoreKey("ana"))).toBe(false)
  })
})
