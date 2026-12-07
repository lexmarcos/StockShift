import "@testing-library/jest-dom/vitest"
import { cleanup } from "@testing-library/react"
import { afterAll, afterEach, beforeAll } from "vitest"

import { testServer } from "@/testing/test-server"

beforeAll(() => {
  testServer.listen({ onUnhandledRequest: "error" })
})

// vitest runs without globals, so Testing Library can't register this itself.
afterEach(() => {
  cleanup()
  testServer.resetHandlers()
})

afterAll(() => {
  testServer.close()
})
