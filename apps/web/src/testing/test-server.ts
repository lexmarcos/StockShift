import { setupServer } from "msw/node"

/**
 * The network every test runs against. Tests add handlers (FakeAuthApi,
 * ScriptedEndpoint); an unhandled request fails the test.
 */
export const testServer = setupServer()
