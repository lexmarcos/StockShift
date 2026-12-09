import { http, HttpResponse, type HttpHandler } from "msw"

import { apiUrl } from "@/testing/api-url"

type Method = "get" | "post" | "put" | "patch" | "delete"

/**
 * One API endpoint that answers what the test scripts and records what it
 * received. For api-client tests; screens use FakeAuthApi.
 *
 * @example
 * const me = new ScriptedEndpoint("get", "/auth/me").respondWith(() => HttpResponse.json({}))
 * testServer.use(me.handler())
 */
export class ScriptedEndpoint {
  readonly received: Request[] = []
  private respond: () => Response = () =>
    new HttpResponse(null, { status: 204 })

  private readonly method: Method
  private readonly path: string

  constructor(method: Method, path: string) {
    this.method = method
    this.path = path
  }

  respondWith(respond: () => Response): this {
    this.respond = respond
    return this
  }

  handler(): HttpHandler {
    return http[this.method](apiUrl(this.path), ({ request }) => {
      this.received.push(request.clone())
      return this.respond()
    })
  }
}
