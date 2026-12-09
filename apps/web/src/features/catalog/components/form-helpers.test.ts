import { describe, expect, it } from "vitest"

import type { PhotoItem } from "../utils/product-save-plan"
import { movePhoto } from "./photos-field"
import { formatChangedAt } from "./price-history-overlay"
import { addTag } from "./tags-field"

describe("addTag", () => {
  it("adds a trimmed name once, whatever its case", () => {
    expect(addTag(["Doce"], "  Cítrico  ")).toEqual(["Doce", "Cítrico"])
    expect(addTag(["Doce"], " doce ")).toEqual(["Doce"])
    expect(addTag(["Doce"], "   ")).toEqual(["Doce"])
    expect(addTag([], "Muito   suave")).toEqual(["Muito suave"])
  })
})

const item = (key: string): PhotoItem => ({
  kind: "new",
  key,
  file: new Blob(),
  previewUrl: "",
})
const keys = (items: PhotoItem[]) => items.map((i) => i.key)

describe("movePhoto", () => {
  it("moves a photo to the cover or one step, within bounds", () => {
    const items = [item("a"), item("b"), item("c")]
    expect(keys(movePhoto(items, 2, 0))).toEqual(["c", "a", "b"])
    expect(keys(movePhoto(items, 0, 1))).toEqual(["b", "a", "c"])
    expect(keys(movePhoto(items, 1, 9))).toEqual(["a", "c", "b"])
    expect(keys(items)).toEqual(["a", "b", "c"])
  })
})

describe("formatChangedAt", () => {
  it("writes date and time the Brazilian way", () => {
    expect(formatChangedAt("2026-12-09T17:30:00")).toBe("09/12/2026, 17:30")
  })
})
