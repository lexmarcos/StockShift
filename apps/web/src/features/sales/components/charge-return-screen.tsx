import { useEffect, useRef, useState, type ReactNode } from "react"
import { Link, Navigate, useLocation, useNavigate } from "react-router"

import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { paths } from "@/config/paths"
import { ApiError } from "@/lib/api-client"
import { useMe } from "@/lib/auth"
import { deviceStorage } from "@/lib/device-storage"

import { useSendCardChargeReturn } from "../api/send-card-charge-return"
import { draftHolds } from "../utils/charge-draft"
import { readChargeReturn, type ChargeReturn } from "../utils/charge-return"
import { savedSaleDraft } from "../utils/sale-draft"

const GO_BACK = "Pronto. Volte ao StockShift para confirmar a venda."
const ANSWER_THERE = "Volte ao StockShift e responda se a cobrança aprovou."
const WHERE =
  "Se você abriu o StockShift pelo ícone na tela do celular, volte por ele."

/**
 * The page InfinitePay's app opens when a charge ends. Its address brings
 * the codes and who charged: it is read once, into memory, and taken off
 * the address bar before anything else happens; nothing is stored, logged
 * or requested before that. The return never says whether the card was
 * approved, so this page doesn't either.
 *
 * @example <ChargeReturnScreen />
 */
export function ChargeReturnScreen() {
  const location = useLocation()
  const navigate = useNavigate()
  const [back] = useState(() => readChargeReturn(location.search))
  const stripped = location.search === "" && location.hash === ""
  useEffect(() => {
    if (!stripped) void navigate(location.pathname, { replace: true })
  }, [stripped, navigate, location.pathname])
  return stripped ? (
    <ReturnedCharge back={back} />
  ) : (
    <Frame title="Voltando do InfinitePay">
      <Spinner className="size-6 text-muted-foreground" />
    </Frame>
  )
}

/** Sends the codes, once by itself, then whenever she asks again. */
function useRelay({ request }: ChargeReturn) {
  const { mutate, status, error } = useSendCardChargeReturn()
  const sent = useRef(false)
  useEffect(() => {
    if (!request || sent.current) return
    sent.current = true
    mutate(request)
  }, [request, mutate])
  // A refusal (422) is an address that came broken: nothing to try again.
  const refused =
    error instanceof ApiError && error.status < 500 && error.status !== 429
  return {
    sending: request !== null && (status === "idle" || status === "pending"),
    failed: error !== null && !refused,
    complete: status === "success",
    retry: () => {
      if (request) mutate(request)
    },
  }
}

function ReturnedCharge({ back }: { back: ChargeReturn }) {
  const relay = useRelay(back)
  const me = useMe()
  const user = me.data ?? null
  // The sale waiting for this charge is in this very browser.
  const here =
    user !== null &&
    back.orderRef !== null &&
    draftHolds(savedSaleDraft(deviceStorage(), user.user_id), {
      orderRef: back.orderRef,
    })
  const checking = me.isPending && me.fetchStatus === "fetching"
  if (relay.sending || (checking && back.orderRef !== null))
    return (
      <Frame title="Voltando do InfinitePay">
        <output className="flex items-center gap-2 text-base">
          <Spinner />
          Guardando o código da cobrança…
        </output>
      </Frame>
    )
  if (here && !relay.failed)
    return <Navigate to={paths.sales.newSale.getHref()} replace />
  const next = here
    ? paths.sales.newSale.getHref()
    : paths.sales.charges.getHref()
  if (relay.failed)
    return (
      <Frame title={ANSWER_THERE}>
        <p className="text-base text-muted-foreground">
          O código da cobrança não chegou ao StockShift, mas a venda não depende
          dele. Para guardar o código, tente de novo.
        </p>
        <Button size="lg" onClick={relay.retry}>
          Tentar de novo
        </Button>
        <ContinueHere to={next} />
      </Frame>
    )
  return (
    <Frame title={relay.complete && !back.warned ? GO_BACK : ANSWER_THERE}>
      <p className="text-base text-muted-foreground">{WHERE}</p>
      <ContinueHere to={next} />
    </Frame>
  )
}

/** For who sells in this browser; asks to log in when there's no session. */
function ContinueHere({ to }: { to: string }) {
  return (
    <Link
      to={to}
      className={buttonVariants({ variant: "outline", size: "lg" })}
    >
      Continuar neste navegador
    </Link>
  )
}

function Frame(props: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-svh max-w-sm flex-col items-center justify-center gap-4 px-6 text-center">
      <title>Cobrança no InfinitePay · StockShift</title>
      <h1 className="text-2xl font-medium">{props.title}</h1>
      {props.children}
    </main>
  )
}
