// iPhone Safari zooms the whole page when a form field with a font size
// under 16px gets focus. Every field primitive must use 16px on touch screens
// (`pointer-coarse:text-base`); smaller text is fine with a mouse.
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"

import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { Input } from "./input"
import { NativeSelect, NativeSelectOption } from "./native-select"
import { Textarea } from "./textarea"

/** Primitives that render a focusable text or select field. */
const FIELD_SOURCE =
  /<(select|input|textarea)\b|@base-ui\/react\/(input|field|number-field|autocomplete|combobox)/

// One renderer per field primitive, returning the focusable element.
const FIELDS: Record<string, () => HTMLElement> = {
  "native-select.tsx": () => {
    render(
      <NativeSelect aria-label="Depósito">
        <NativeSelectOption value="a">A</NativeSelectOption>
      </NativeSelect>
    )
    return screen.getByRole("combobox", { name: "Depósito" })
  },
  "input.tsx": () => {
    render(<Input aria-label="E-mail" />)
    return screen.getByRole("textbox", { name: "E-mail" })
  },
  "textarea.tsx": () => {
    render(<Textarea aria-label="Observação" />)
    return screen.getByRole("textbox", { name: "Observação" })
  },
}

const SMALL_TEXT = new Set(["text-xs", "text-sm"])
// Variants that style something other than the typed text (Safari's zoom
// only looks at the field's own font size).
const NOT_THE_FIELD_TEXT = new Set(["pointer-fine", "file", "placeholder"])

/**
 * Small text that can reach a touch screen: `text-sm`, but also variant
 * forms like `md:text-sm` (a touch tablet is `md` wide).
 */
function isSmallOnTouch(className: string): boolean {
  const variants = className.split(":")
  const utility = variants.pop() ?? ""
  if (!SMALL_TEXT.has(utility)) return false
  return !variants.some((variant) => NOT_THE_FIELD_TEXT.has(variant))
}

function fieldFiles(): string[] {
  const dir = import.meta.dirname
  return readdirSync(dir)
    .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
    .filter((file) =>
      FIELD_SOURCE.test(readFileSync(path.join(dir, file), "utf8"))
    )
}

describe("form fields on touch screens", () => {
  it("has a renderer for every field primitive in ui/", () => {
    const missing = fieldFiles().filter((file) => !(file in FIELDS))
    expect(
      missing,
      "add these to FIELDS in field-font-size.repo.test.tsx"
    ).toEqual([])
  })

  it.each(Object.keys(FIELDS))("%s is 16px on touch screens", (file) => {
    const renderField = FIELDS[file]
    if (renderField === undefined) throw new Error(`no renderer for ${file}`)
    const classes = renderField().className.split(/\s+/)
    const small = classes.filter(isSmallOnTouch)
    if (small.length === 0) return
    expect(classes, `${file} uses ${small.join(", ")}`).toContain(
      "pointer-coarse:text-base"
    )
  })
})
