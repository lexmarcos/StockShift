import { describe, expect, it } from "vitest"

import { paths } from "./paths"

describe("paths", () => {
  it("builds plain auth links", () => {
    expect(paths.auth.login.getHref()).toBe("/entrar")
    expect(paths.auth.signup.getHref()).toBe("/criar-conta")
    expect(paths.home.getHref()).toBe("/")
  })

  it("carries the page to return to, encoded", () => {
    expect(paths.auth.login.getHref("/?aba=lotes")).toBe(
      "/entrar?redirectTo=%2F%3Faba%3Dlotes"
    )
    expect(paths.auth.signup.getHref("/estoque")).toBe(
      "/criar-conta?redirectTo=%2Festoque"
    )
  })

  it("leaves out a redirect to home, the default", () => {
    expect(paths.auth.login.getHref("/")).toBe("/entrar")
    expect(paths.auth.login.getHref(null)).toBe("/entrar")
  })

  it("links the password screen, with the page to return to", () => {
    expect(paths.account.password.getHref()).toBe("/conta/senha")
    expect(paths.account.password.getHref("/estoque")).toBe(
      "/conta/senha?redirectTo=%2Festoque"
    )
  })
})
