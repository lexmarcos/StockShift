import { useQueryClient, type QueryClient } from "@tanstack/react-query"

import { useDeliveryServices } from "@/components/delivery/delivery-services"
import { companyLogoSrc } from "@/lib/company-logo"
import { getCompanySettingsQueryOptions } from "@/lib/company-settings"
import type { ImagePrinter, PrintableImage } from "@/lib/print-image"

import { RECEIPT_LOGO_PX } from "../utils/receipt-logo"

/** The logo to print now; `null` when the company has none. Rejects when it can't be had. */
export type LoadReceiptLogo = () => Promise<PrintableImage | null>

/** The customer is at the counter: past this the receipt goes without it. */
const LOGO_WAIT_MS = 8000

function withinWait<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`logo not ready in ${LOGO_WAIT_MS} ms`)),
      LOGO_WAIT_MS
    )
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

async function currentLogo(
  queryClient: QueryClient,
  printImage: ImagePrinter
): Promise<PrintableImage | null> {
  const settings = await queryClient.fetchQuery({
    ...getCompanySettingsQueryOptions(),
    // Offline fails at once instead of waiting for the connection.
    networkMode: "always",
  })
  if (!settings.logo) return null
  return printImage(companyLogoSrc(settings.logo), RECEIPT_LOGO_PX)
}

/**
 * Loads the company's logo when a receipt is made, never before: most
 * receipts go by WhatsApp, which carries no image. The settings are read
 * again each time, so a logo changed on another phone is the one printed.
 *
 * @example const loadLogo = useReceiptLogo(); <ReceiptActions loadLogo={loadLogo} … />
 */
export function useReceiptLogo(): LoadReceiptLogo {
  const queryClient = useQueryClient()
  const { printImage } = useDeliveryServices()
  return () => withinWait(currentLogo(queryClient, printImage))
}
