// The same rule as the API's `CheckoutUrl` (sales `gateway.rs`), applied
// again before the address is shown, copied or sent to a customer.

const MAX_ADDRESS_CHARS = 2048
/** Their own domains and subdomains: "evilinfinitepay.io" is neither. */
const INFINITEPAY_HOST =
  /^(?:[a-z0-9-]+\.)*(?:infinitepay\.com\.br|infinitepay\.io)$/

// Not `URL.canParse`: iPhones before iOS 17 don't have it.
function parsed(raw: string): URL | null {
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

/**
 * `raw` when it is a plain https address on InfinitePay (no user, no
 * port), else null.
 *
 * @example infinitePayAddress("https://checkout.infinitepay.com.br/loja?lenc=x") // the same
 * @example infinitePayAddress("https://evilinfinitepay.io/loja") // null
 */
export function infinitePayAddress(raw: string | null): string | null {
  if (raw === null || raw.length > MAX_ADDRESS_CHARS) return null
  const url = parsed(raw)
  if (!url || url.protocol !== "https:") return null
  if (url.username !== "" || url.password !== "" || url.port !== "") return null
  return INFINITEPAY_HOST.test(url.hostname) ? url.href : null
}
