import { createContext, useContext, type ReactNode } from "react"

import {
  browserPdfDelivery,
  type PdfDelivery,
} from "@/components/labels/pdf-delivery"
import { printImageOnCanvas, type ImagePrinter } from "@/lib/print-image"
import { browserWindowOpener, type WindowOpener } from "@/lib/window-opener"

// How documents leave the app (receipts): the PDF share sheet / object URLs,
// new windows (WhatsApp links) and the images printed on them. The browser's by default; `renderApp`
// provides fakes so route tests can press the buttons. Only receipt screens
// read it, so nothing here reaches the login's JS (the build guard checks).

export type DeliveryServices = {
  pdf: PdfDelivery
  opener: WindowOpener
  printImage: ImagePrinter
}

const BROWSER: DeliveryServices = {
  pdf: browserPdfDelivery,
  opener: browserWindowOpener,
  printImage: printImageOnCanvas,
}

const DeliveryServicesContext = createContext<DeliveryServices>(BROWSER)

/**
 * Replaces the browser's delivery services below it (tests).
 *
 * @example <DeliveryServicesProvider services={{ pdf: new FakePdfDelivery(), opener: new FakeWindowOpener(), printImage: new FakeImagePrinter().print }}>…</DeliveryServicesProvider>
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
