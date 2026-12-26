import "@testing-library/jest-dom/vitest"
import { cleanup, configure } from "@testing-library/react"
import { afterAll, afterEach, beforeAll } from "vitest"

import { testServer } from "@/testing/test-server"

// findBy*/waitFor give up after 1 s by default. Under a parallel run on a
// loaded machine (several agents compiling Rust), a full route render can take
// longer, failing tests that pass in isolation. This only raises the ceiling
// on waiting; a real regression still fails, just later.
configure({ asyncUtilTimeout: 5000 })

// jsdom has the function but only complains about it; every link followed
// calls it (`useOpenAtTop`). The tests about scrolling stub their own.
// (The wasm project runs in Node, without a window.)
if (globalThis.window) globalThis.window.scrollTo = () => {}

beforeAll(() => {
  testServer.listen({ onUnhandledRequest: "error" })
})

// vitest runs without globals, so Testing Library can't register this itself.
afterEach(() => {
  cleanup()
  testServer.resetHandlers()
  // Drafts and remembered choices (inventory) live in localStorage, which
  // jsdom keeps for the whole file: each test starts without them. (The
  // wasm project runs in Node, without localStorage.)
  globalThis.localStorage?.clear()
})

afterAll(() => {
  testServer.close()
})
