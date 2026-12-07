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

  it("keeps a caller's layout classes", () => {
    expect(
      buttonVariants({ variant: "outline", className: "w-full" }).split(" ")
    ).toContain("w-full")
  })
})
