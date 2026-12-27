import { useEffect, useState, type ReactNode } from "react"
import { Link, useLocation, useNavigate, type Location } from "react-router"

import { CopyButton } from "@/components/copy-button"
import { buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { paths } from "@/config/paths"
import { randomUuid } from "@/utils/random-uuid"

import { EraseButton } from "./erase-button"
import { momentWords, returnText } from "./result-text"
import { readTestReturn, type ReturnReading } from "./return-reading"
import {
  forgetReturns,
  keepReturn,
  savedAttempts,
  savedReturns,
  withReturn,
  type TestReturn,
} from "./test-memory"
import { thisBrowser } from "./this-browser"

// Temporary (see test-start.tsx): where InfinitePay's app comes back to in a
// test. Public and alone: an iPhone opens it in Safari, without the session
// or the storage of the installed app. It makes no request at all.

/** What this history entry already read, and in which load of the page. */
type Marker = { testReturn: string; load: number }

function markerIn(state: unknown): Marker | null {
  if (typeof state !== "object" || state === null) return null
  if (!("testReturn" in state) || !("load" in state)) return null
  const { testReturn, load } = state
  return typeof testReturn === "string" && typeof load === "number"
    ? { testReturn, load }
    : null
}

/**
 * The return to show again: after a reload, or going back to it. The same
 * clean address opened anew keeps the marker too (Chrome), and that may be
 * InfinitePay coming back with nothing, so it counts as another return.
 */
function readBefore({ search, hash, state }: Location): string | null {
  const marker = markerIn(state)
  if (!marker || search !== "" || hash !== "") return null
  const [load] = performance.getEntriesByType("navigation")
  const openedAnew =
    marker.load !== performance.timeOrigin &&
    load !== undefined &&
    "type" in load &&
    load.type === "navigate"
  return openedAnew ? null : marker.testReturn
}

function arrival({ search, hash }: Location): TestReturn {
  return {
    id: randomUuid(),
    at: new Date().toISOString(),
    where: thisBrowser(),
    reading: readTestReturn(search, hash),
  }
}

/**
 * Reads the address once, into memory, and takes it off the address bar
 * before anything is kept or shown.
 */
export default function InfinitePayTestReturnRoute() {
  const location = useLocation()
  const navigate = useNavigate()
  const [again] = useState(() => readBefore(location))
  const [arrived] = useState(() => (again ? null : arrival(location)))
  const id = again ?? arrived?.id ?? null
  const settled =
    location.search === "" &&
    location.hash === "" &&
    markerIn(location.state)?.testReturn === id
  useEffect(() => {
    if (!settled)
      void navigate(location.pathname, {
        replace: true,
        state: { testReturn: id, load: performance.timeOrigin },
      })
  }, [settled, navigate, location.pathname, id])
  if (!settled)
    return (
      <Frame>
        <Spinner className="size-6 text-muted-foreground" />
      </Frame>
    )
  return (
    <Frame>
      <Arrived id={id} arrived={arrived} />
    </Frame>
  )
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-svh max-w-lg flex-col gap-6 px-4 pt-[max(--spacing(6),env(safe-area-inset-top))] pb-[max(--spacing(8),env(safe-area-inset-bottom))]">
      <title>Teste temporário · StockShift</title>
      <header className="flex flex-col gap-2">
        <p className="text-sm font-medium text-muted-foreground">
          Teste temporário
        </p>
        <h1 className="text-2xl font-medium">O que o InfinitePay mandou</h1>
      </header>
      {children}
    </main>
  )
}

function Arrived(props: { id: string | null; arrived: TestReturn | null }) {
  const { arrived } = props
  // Kept in an effect, once per id: a render alone writes nothing.
  const [before] = useState(savedReturns)
  useEffect(() => {
    if (arrived) keepReturn(arrived)
  }, [arrived])
  const [erased, setErased] = useState(false)
  const kept = arrived ? withReturn(before, arrived) : before
  const returns = erased ? [] : kept
  const shown = returns.find(({ id }) => id === props.id) ?? null
  const erase = () => {
    forgetReturns()
    setErased(true)
  }
  return (
    <>
      {shown && <ReturnDetails key={shown.id} shown={shown} />}
      <WayBack orderId={shown?.reading.testOrderId ?? null} />
      <History returns={returns} onErase={erase} />
    </>
  )
}

function ReturnDetails({ shown }: { shown: TestReturn }) {
  const { reading } = shown
  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="text-xl font-medium">{reading.title}</p>
        <p className="text-base text-muted-foreground">
          {momentWords(shown.at)} · {shown.where}
        </p>
      </div>
      {reading.realCharge && (
        <p className="rounded-2xl border px-4 py-3 text-base">
          Isto é de uma cobrança de verdade, não de um teste. Volte ao
          StockShift e responda lá se ela aprovou.
        </p>
      )}
      <CopyButton
        text={returnText(shown)}
        label="Copiar resultado"
        copiedLabel="Resultado copiado"
      />
      <Fields reading={reading} />
      <p className="text-base text-muted-foreground">
        Esta página não diz se o cartão aprovou: ela só mostra o que veio.
        Nenhuma venda foi feita.
      </p>
    </>
  )
}

function Fields({ reading }: { reading: ReturnReading }) {
  const { fields, missing, warned } = reading
  return (
    <>
      {fields.length === 0 ? (
        <p className="rounded-2xl border px-4 py-3 text-base">
          Nenhum campo veio. Se foi o InfinitePay que abriu esta página, isso já
          é um resultado: copie e envie. Se você abriu para conferir, ela está
          funcionando.
        </p>
      ) : (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">
            O que veio, na ordem
          </h2>
          <dl className="flex flex-col overflow-hidden rounded-2xl border">
            {fields.map(({ name, says }) => (
              <div
                key={name}
                className="flex flex-col gap-0.5 border-b px-4 py-2.5 last:border-b-0"
              >
                <dt className="text-sm break-all text-muted-foreground">
                  {name}
                </dt>
                <dd className="text-base break-all">{says}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-base">
        <dt className="text-muted-foreground">Faltou</dt>
        <dd className="min-w-0 break-words">
          {missing.join(", ") || "Nada: vieram todos os campos esperados"}
        </dd>
        <dt className="text-muted-foreground">Aviso (warning)</dt>
        <dd>{warned ? "Veio" : "Não veio"}</dd>
      </dl>
    </>
  )
}

/** In the browser the test started from (Android), the tests are one tap away. */
function WayBack({ orderId }: { orderId: string | null }) {
  const [attempts] = useState(savedAttempts)
  if (attempts.some((attempt) => attempt.orderId === orderId))
    return (
      <Link
        to={paths.account.infinitePayTest.getHref()}
        className={buttonVariants({ size: "lg" })}
      >
        Voltar aos testes
      </Link>
    )
  return (
    <p className="text-base">
      Volte ao StockShift pelo ícone na tela do celular.
    </p>
  )
}

function History(props: {
  returns: readonly TestReturn[]
  onErase: () => void
}) {
  const { returns } = props
  if (returns.length === 0)
    return (
      <p className="text-base text-muted-foreground">
        Nenhum retorno guardado neste navegador.
      </p>
    )
  return (
    <section className="flex flex-col gap-2 border-t pt-6">
      <h2 className="text-sm font-medium text-muted-foreground">
        Guardados neste navegador ({returns.length})
      </h2>
      <ul className="flex flex-col overflow-hidden rounded-2xl border">
        {returns.map(({ id, at, reading }) => (
          <li
            key={id}
            className="flex flex-col gap-0.5 border-b px-4 py-2.5 last:border-b-0"
          >
            <span className="text-base font-medium">{reading.title}</span>
            <span className="text-sm text-muted-foreground">
              {momentWords(at)} · {countWords(reading)}
            </span>
          </li>
        ))}
      </ul>
      <CopyButton
        key={returns.length}
        text={returns.map(returnText).join("\n\n")}
        label="Copiar todos"
        copiedLabel="Todos copiados"
      />
      <EraseButton what="os retornos" onErase={props.onErase} />
    </section>
  )
}

function countWords({ fields, warned }: ReturnReading): string {
  const count =
    fields.length === 0
      ? "nenhum campo"
      : fields.length === 1
        ? "1 campo"
        : `${fields.length} campos`
  return warned ? `${count}, com aviso` : count
}
