import { HttpResponse } from "msw"

// Pieces shared by the named fakes (FakeAuthApi, FakeAccessApi).

/** Pending request the test releases by hand, to observe loading states. */
export type Hold = { release: () => void; promise: Promise<void> }

const notYetReleasable = () => {
  throw new Error("hold released before its promise existed")
}

/** @example const hold = createHold(); …; hold.release() */
export function createHold(): Hold {
  let release: () => void = notYetReleasable
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { release, promise }
}

/**
 * An API error answer (problem+json), with the API's English `detail`.
 *
 * @example return problem(409, "email already registered")
 */
export function problem(
  status: number,
  detail: string,
  headers: Record<string, string> = {}
) {
  return HttpResponse.json(
    { title: "Error", status, detail },
    {
      status,
      headers: { "Content-Type": "application/problem+json", ...headers },
    }
  )
}
