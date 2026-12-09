import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"

import { Toaster } from "@/components/ui/toast"
import { FakeServiceWorkerHost } from "@/testing/fake-service-worker"
import { findToast, queryToasts } from "@/testing/find-toast"

import { registerServiceWorker, SERVICE_WORKER_URL } from "./service-worker"
import { createToasts, type Notifier } from "./toasts"

const UPDATE = "Nova versão disponível"

async function start({ controlled }: { controlled: boolean }) {
  const host = new FakeServiceWorkerHost({ controlled })
  const toasts = createToasts()
  render(
    <Toaster toastManager={toasts}>
      <p>app</p>
    </Toaster>
  )
  await act(() => registerServiceWorker(host, toasts))
  return { host, registration: host.registration }
}

describe("service worker updates", () => {
  it("registers the worker at the site root", async () => {
    const { host } = await start({ controlled: false })

    expect(host.registered).toEqual([SERVICE_WORKER_URL])
  })

  it("offers nothing on the first install (no older version to replace)", async () => {
    const { host, registration } = await start({ controlled: false })

    const worker = registration.findUpdate()
    act(() => worker.becomes("installed"))
    act(() => host.takeOver())

    expect(queryToasts(UPDATE)).toHaveLength(0)
    expect(host.reloads).toBe(0)
  })

  it("offers a new version and reloads only after Atualizar", async () => {
    const { host, registration } = await start({ controlled: true })

    const worker = registration.findUpdate()
    act(() => worker.becomes("installed"))
    expect(await findToast(UPDATE)).toBeVisible()
    expect(worker.messages).toEqual([])
    expect(host.reloads).toBe(0)

    await userEvent.click(screen.getByRole("button", { name: "Atualizar" }))
    expect(worker.messages).toEqual([{ type: "SKIP_WAITING" }])
    act(() => host.takeOver())

    expect(host.reloads).toBe(1)
  })

  it("never reloads on its own when another tab activated the update", async () => {
    const { host, registration } = await start({ controlled: true })
    const worker = registration.findUpdate()
    act(() => worker.becomes("installed"))
    await findToast(UPDATE)

    act(() => host.takeOver())

    expect(host.reloads).toBe(0)
  })

  it("offers an update that was already waiting from an earlier visit", async () => {
    const host = new FakeServiceWorkerHost({ controlled: true })
    host.registration.waiting = host.registration.findUpdate()
    const toasts = createToasts()
    render(
      <Toaster toastManager={toasts}>
        <p>app</p>
      </Toaster>
    )

    await act(() => registerServiceWorker(host, toasts))

    expect(await findToast(UPDATE)).toBeVisible()
  })

  it("keeps the offer on screen until it is answered", async () => {
    const host = new FakeServiceWorkerHost({ controlled: true })
    const added: Array<Parameters<Notifier["add"]>[0]> = []
    const notifier: Notifier = {
      add: (options) => {
        added.push(options)
        return "toast"
      },
    }
    await registerServiceWorker(host, notifier)

    host.registration.findUpdate().becomes("installed")

    expect(added).toMatchObject([{ title: UPDATE, timeout: 0 }])
  })

  it("looks for updates whenever the app comes back to the screen", async () => {
    const { host, registration } = await start({ controlled: true })

    host.show()
    host.show()

    await waitFor(() => expect(registration.updateChecks).toBe(2))
  })
})
