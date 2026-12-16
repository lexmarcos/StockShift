import { ChargeReturnScreen } from "@/features/sales/components/charge-return-screen"

// Where InfinitePay's app comes back to: public, no guard, no session
// needed (an iPhone opens it in Safari, not in the installed app).
export default function ChargeReturnRoute() {
  return <ChargeReturnScreen />
}
