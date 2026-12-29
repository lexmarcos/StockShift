import { QueryClientProvider } from "@tanstack/react-query"
import { renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { DeliveryServicesProvider } from "@/components/delivery/delivery-services"
import { createQueryClient } from "@/lib/react-query"
import { FakeCompanySettingsApi } from "@/testing/fake-company-settings-api"
import { FakeImagePrinter } from "@/testing/fake-image-printer"
import { FakePdfDelivery } from "@/testing/fake-pdf-delivery"
import { FakeWindowOpener } from "@/testing/fake-window-opener"
import { salesSession } from "@/testing/sales-fixtures"
import { testServer } from "@/testing/test-server"

import { useReceiptLogo } from "./use-receipt-logo"

function setup() {
  const session = salesSession()
  const settings = new FakeCompanySettingsApi(session.auth).withLogo()
  testServer.use(...session.auth.handlers(), ...settings.handlers())
  const images = new FakeImagePrinter({ width: 3000, height: 1000 })
  const services = {
    pdf: new FakePdfDelivery(),
    opener: new FakeWindowOpener(),
    printImage: images.print,
  }
  const queryClient = createQueryClient()
  const wrapper = (props: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <DeliveryServicesProvider services={services}>
        {props.children}
      </DeliveryServicesProvider>
    </QueryClientProvider>
  )
  const { result } = renderHook(() => useReceiptLogo(), { wrapper })
  return { settings, images, load: () => result.current() }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("useReceiptLogo", () => {
  it("loads the logo the company has now, at print size", async () => {
    const { settings, images, load } = setup()

    await expect(load()).resolves.toMatchObject({ width: 709, height: 236 })
    settings.withLogo()
    await load()

    expect(images.printed).toEqual([
      "/api/company/logo/logo-1",
      "/api/company/logo/logo-2",
    ])
  })

  it("is null in a company without one", async () => {
    const { settings, images, load } = setup()
    settings.logo = null

    await expect(load()).resolves.toBeNull()
    expect(images.printed).toEqual([])
  })

  it("gives up after 8 s: a receipt doesn't wait for an image", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const { settings, load } = setup()
    const release = settings.hold("read")
    const refused = expect(load()).rejects.toThrow("logo not ready in 8000 ms")

    await vi.advanceTimersByTimeAsync(8000)

    await refused
    release()
  })
})
