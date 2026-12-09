import { screen, waitFor } from "@testing-library/react"
import { HttpResponse } from "msw"
import { describe, expect, it } from "vitest"
import { z } from "zod"

import { api as apiClient } from "@/lib/api-client"
import { getMeQueryOptions } from "@/lib/auth"
import { FakeAuthApi } from "@/testing/fake-auth-api"
import { findToast, queryToasts } from "@/testing/find-toast"
import { renderApp, type Device } from "@/testing/render-app"
import { ScriptedEndpoint } from "@/testing/scripted-endpoint"
import { testServer } from "@/testing/test-server"

const EMAIL = "ana@acme.com"
const PASSWORD = "senha-forte-123"
const SESSION_ENDED = "Sua sessão terminou. Entre de novo."

function loggedIn(): FakeAuthApi {
  return new FakeAuthApi()
    .withAccount({ email: EMAIL, password: PASSWORD })
    .loggedInAs(EMAIL)
}

/** A non-auth endpoint whose session the API no longer accepts. */
function productsAnswering401(): ScriptedEndpoint {
  const endpoint = new ScriptedEndpoint("get", "/products").respondWith(() =>
    HttpResponse.json(
      { title: "Unauthorized", status: 401, detail: "authentication required" },
      { status: 401 }
    )
  )
  testServer.use(endpoint.handler())
  return endpoint
}

describe.each<Device>(["phone", "desktop"])("session ended on %s", (device) => {
  it("sends a 401 from any query to login with the page and a toast, once", async () => {
    const products = productsAnswering401()
    const app = renderApp("/?aba=lotes", { api: loggedIn(), device })
    await screen.findByRole("heading", { name: "Acme Distribuidora" })
    app.queryClient.setQueryData(["products", "other"], ["Lote 7"])

    await app.queryClient
      .fetchQuery({
        queryKey: ["products"],
        queryFn: () => apiClient.get("/products", z.array(z.string())),
      })
      .catch(() => undefined)

    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
    expect(app.router.state.location.search).toBe(
      "?redirectTo=%2F%3Faba%3Dlotes"
    )
    expect(await findToast(SESSION_ENDED)).toBeVisible()
    expect(app.queryClient.getQueryData(["products", "other"])).toBeUndefined()
    await waitFor(() => expect(products.received).toHaveLength(1))
    expect(queryToasts(SESSION_ENDED)).toHaveLength(1)
  })
})

it("notices an ended session when the user is checked again", async () => {
  const api = loggedIn()
  const app = renderApp("/", { api })
  await screen.findByRole("heading", { name: "Acme Distribuidora" })
  api.endSession()

  await app.queryClient.invalidateQueries({
    queryKey: getMeQueryOptions().queryKey,
  })

  expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
  expect(await findToast(SESSION_ENDED)).toBeVisible()
})

it("doesn't call a wrong password on login an ended session", async () => {
  const app = renderApp("/entrar", {
    api: new FakeAuthApi().withAccount({ email: EMAIL, password: PASSWORD }),
  })

  await app.user.type(await screen.findByLabelText("E-mail"), EMAIL)
  await app.user.type(screen.getByLabelText("Senha"), "outra-senha-1")
  await app.user.click(screen.getByRole("button", { name: "Entrar" }))

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "E-mail ou senha incorretos."
  )
  expect(queryToasts(SESSION_ENDED)).toEqual([])
})

it("logs out quietly when the session had already ended", async () => {
  const app = renderApp("/conta", {
    api: loggedIn().failWith("logout", { status: 401 }),
  })

  await app.user.click(await screen.findByRole("button", { name: "Sair" }))

  expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
  expect(queryToasts(SESSION_ENDED)).toEqual([])
})

it("replaces the notice instead of stacking when a new session ends at once", async () => {
  const api = loggedIn()
  const app = renderApp("/", { api })
  await screen.findByRole("heading", { name: "Acme Distribuidora" })
  const checkUser = () =>
    app.queryClient.invalidateQueries({
      queryKey: getMeQueryOptions().queryKey,
    })

  api.endSession()
  await checkUser()
  await findToast(SESSION_ENDED)
  // Let each redirect settle (the login route is lazy) before the next
  // step, or the next navigation overtakes a pending one.
  await screen.findByRole("heading", { name: "Entrar" })
  api.loggedInAs(EMAIL)
  await checkUser()
  await waitFor(() => expect(app.router.state.location.pathname).toBe("/"))
  await screen.findByRole("heading", { name: "Acme Distribuidora" })
  api.endSession()
  await checkUser()

  expect(await screen.findByRole("heading", { name: "Entrar" })).toBeVisible()
  expect(queryToasts(SESSION_ENDED)).toHaveLength(1)
})
