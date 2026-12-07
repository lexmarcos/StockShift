import { QueryClientProvider } from "@tanstack/react-query"
import { renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it } from "vitest"

import { FakeAuthApi } from "@/testing/fake-auth-api"
import { testServer } from "@/testing/test-server"

import { ApiError } from "./api-client"
import {
  getMe,
  loginInputSchema,
  logout,
  signupInputSchema,
  useUser,
} from "./auth"
import { createQueryClient } from "./react-query"

const SIGNUP = {
  company_name: "Acme Distribuidora",
  display_name: "Ana Souza",
  email: "ana@acme.com",
  password: "senha-forte-123",
}

function messages(result: {
  success: boolean
  error?: { issues: Array<{ message: string }> }
}) {
  return result.error?.issues.map((issue) => issue.message) ?? []
}

function serve(api: FakeAuthApi): FakeAuthApi {
  testServer.use(...api.handlers())
  return api
}

describe("signupInputSchema", () => {
  it("accepts valid input and trims names and e-mail", () => {
    const parsed = signupInputSchema.parse({
      ...SIGNUP,
      company_name: " Acme Distribuidora ",
      email: " ana@acme.com",
    })

    expect(parsed).toEqual(SIGNUP)
  })

  it("counts password characters like the API (an emoji is one)", () => {
    expect(
      signupInputSchema.safeParse({
        ...SIGNUP,
        password: "🔒🔒🔒🔒🔒🔒🔒🔒🔒🔒",
      }).success
    ).toBe(true)
    expect(
      messages(
        signupInputSchema.safeParse({ ...SIGNUP, password: "🔒🔒🔒🔒🔒" })
      )
    ).toEqual(["A senha precisa de pelo menos 10 caracteres (tem 5)."])
  })

  it("caps the password at 128 characters", () => {
    expect(
      messages(
        signupInputSchema.safeParse({ ...SIGNUP, password: "a".repeat(129) })
      )
    ).toEqual(["Use até 128 caracteres (tem 129)."])
  })

  it("rejects blank, long and multi-line names", () => {
    expect(
      messages(signupInputSchema.safeParse({ ...SIGNUP, company_name: "   " }))
    ).toEqual(["Informe o nome da empresa."])
    expect(
      messages(
        signupInputSchema.safeParse({
          ...SIGNUP,
          display_name: "a".repeat(101),
        })
      )
    ).toEqual(["Use até 100 caracteres (tem 101)."])
    expect(
      messages(
        signupInputSchema.safeParse({ ...SIGNUP, display_name: "Ana\nSouza" })
      )
    ).toEqual(["Use uma linha só, sem quebras."])
  })

  it.each([
    "ana",
    "ana@",
    "@acme.com",
    "ana@@acme.com",
    "ana souza@acme.com",
    "ané@acme.com",
  ])("rejects the e-mail %s like the API would", (email) => {
    expect(messages(signupInputSchema.safeParse({ ...SIGNUP, email }))).toEqual(
      ["E-mail inválido. Use o formato nome@empresa.com.br."]
    )
  })
})

describe("loginInputSchema", () => {
  it("only asks for a password, not its policy", () => {
    expect(
      loginInputSchema.safeParse({ email: "ana@acme.com", password: "x" })
        .success
    ).toBe(true)
    expect(
      messages(loginInputSchema.safeParse({ email: "", password: "" }))
    ).toEqual(["Informe o e-mail.", "Informe a senha."])
  })
})

describe("getMe", () => {
  it("returns the user of the current session", async () => {
    serve(
      new FakeAuthApi()
        .withAccount({ email: "ana@acme.com", password: "p" })
        .loggedInAs("ana@acme.com")
    )

    await expect(getMe()).resolves.toMatchObject({
      email: "ana@acme.com",
      company_name: "Acme Distribuidora",
    })
  })

  it("returns null without a session", async () => {
    serve(new FakeAuthApi())

    await expect(getMe()).resolves.toBeNull()
  })

  it("lets other failures through", async () => {
    serve(new FakeAuthApi().failWith("me", { status: 500 }))

    await expect(getMe()).rejects.toBeInstanceOf(ApiError)
  })
})

describe("logout", () => {
  it("treats an already-ended session (401) as done", async () => {
    serve(new FakeAuthApi())

    await expect(logout()).resolves.toBeUndefined()
  })

  it("reports other failures", async () => {
    serve(new FakeAuthApi().failWith("logout", { status: 503 }))

    await expect(logout()).rejects.toMatchObject({ status: 503 })
  })
})

describe("useUser", () => {
  it("throws outside a logged-in area, naming the fix", async () => {
    serve(new FakeAuthApi())
    const queryClient = createQueryClient({ queries: { retry: false } })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )

    const { result } = renderHook(
      () => {
        try {
          return useUser()
        } catch (error) {
          return error
        }
      },
      { wrapper }
    )

    await waitFor(() => expect(result.current).toBeInstanceOf(Error))
    expect(String(result.current)).toMatch(/render it under <ProtectedRoute>/)
  })
})
