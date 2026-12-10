import { createContext, useContext, type ReactNode } from "react"

import {
  browserPdfDelivery,
  type PdfDelivery,
} from "@/components/labels/pdf-delivery"
import { browserWindowOpener, type WindowOpener } from "@/lib/window-opener"

// How documents leave the app (receipts): the PDF share sheet / object URLs
// and new windows (WhatsApp links). The browser's by default; `renderApp`
// provides fakes so route tests can press the buttons. Only receipt screens
// read it, so nothing here reaches the login's JS (the build guard checks).

export type DeliveryServices = { pdf: PdfDelivery; opener: WindowOpener }

const BROWSER: DeliveryServices = {
  pdf: browserPdfDelivery,
  opener: browserWindowOpener,
}

const DeliveryServicesContext = createContext<DeliveryServices>(BROWSER)

/**
 * Replaces the browser's delivery services below it (tests).
 *
 * @example <DeliveryServicesProvider services={{ pdf: new FakePdfDelivery(), opener: new FakeWindowOpener() }}>…</DeliveryServicesProvider>
 */
export function DeliveryServicesProvider(props: {
  services: DeliveryServices
  children: ReactNode
}) {
  return (
    <DeliveryServicesContext value={props.services}>
      {props.children}
    </DeliveryServicesContext>
  )
}

/** @example const { pdf, opener } = useDeliveryServices() */
export function useDeliveryServices(): DeliveryServices {
  return useContext(DeliveryServicesContext)
}
