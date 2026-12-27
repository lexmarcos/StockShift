import { describe, expect, it } from "vitest"

import { buttonVariants } from "./button"

describe("buttonVariants", () => {
  it("lets the variant's border win over the base's transparent one", () => {
    const classes = buttonVariants({ variant: "outline", size: "lg" }).split(
      " "
    )

    expect(classes).toContain("border-border")
    expect(classes).not.toContain("border-transparent")
  })

  it.each(["default", "outline", "secondary", "ghost"] as const)(
    "shows a pressed %s button as chosen, in light and dark",
    (variant) => {
      const classes = buttonVariants({ variant }).split(" ")

      expect(classes).toContain("aria-pressed:bg-selected")
      expect(classes).toContain("aria-pressed:border-selected-border")
      expect(classes).toContain("aria-pressed:text-selected-foreground")
      expect(classes).toContain("dark:aria-pressed:bg-selected")
    }
  )

  it("shows a chosen radio like a pressed button", () => {
    const classes = buttonVariants({ variant: "outline" }).split(" ")
    const pressed = classes.filter((name) => name.includes("aria-pressed:"))

    expect(pressed.length).toBeGreaterThan(0)
    for (const name of pressed)
      expect(classes).toContain(name.replace("aria-pressed:", "aria-checked:"))
  })

  it("keeps a caller's layout classes", () => {
    expect(
      buttonVariants({ variant: "outline", className: "w-full" }).split(" ")
    ).toContain("w-full")
  })
})
