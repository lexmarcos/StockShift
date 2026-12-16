import { createContext, useContext, type ReactNode } from "react"

import { isPhoneSystem } from "@/lib/phone-system"

// What charging in InfinitePay's app needs from the device. The browser's
// by default; `renderApp(url, { charging })` provides a fake, so route
// tests can be a phone and watch the polling stop.

export type ChargeServices = {
  /** An Android or an iPhone: where InfinitePay's app can be. */
  onPhone: boolean
  /** Where InfinitePay's app comes back to ("https://app.example"). */
  origin: string
  /** How often, and for how long after the page shows, to look for the codes. */
  poll: { everyMs: number; forMs: number }
}

function browserServices(): ChargeServices {
  return {
    onPhone: isPhoneSystem(navigator.userAgent),
    origin: window.location.origin,
    poll: { everyMs: 2000, forMs: 30_000 },
  }
}

const ChargeServicesContext = createContext<ChargeServices | null>(null)

/**
 * Replaces the browser's services below it (tests).
 *
 * @example <ChargeServicesProvider services={{ onPhone: true, origin: "https://loja.test", poll }}>…</ChargeServicesProvider>
 */
export function ChargeServicesProvider(props: {
  services: ChargeServices
  children: ReactNode
}) {
  return (
    <ChargeServicesContext value={props.services}>
      {props.children}
    </ChargeServicesContext>
  )
}

/** @example const { onPhone, origin } = useChargeServices() */
export function useChargeServices(): ChargeServices {
  return useContext(ChargeServicesContext) ?? browserServices()
}
