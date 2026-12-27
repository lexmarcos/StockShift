import { useEffect, useState } from "react"

import { CopyButton } from "@/components/copy-button"
import { NoAccess } from "@/components/feedback/no-access"
import { Page } from "@/components/layouts/page"
import { paths } from "@/config/paths"
import { useChargeServices } from "@/features/sales/components/charge-services"
import { useUser } from "@/lib/auth"

import { EraseButton } from "./erase-button"
import { ownsCompany } from "./owner"
import { attemptsText } from "./result-text"
import { ScenarioCard } from "./scenario-card"
import { readTestOrderId, SCENARIOS } from "./scenarios"
import {
  saveAttempts,
  savedAttempts,
  savedReturns,
  type Attempt,
} from "./test-memory"
import { thisBrowser } from "./this-browser"

// Temporary: finds out, on real phones, what InfinitePay's app sends back
// for an approved, declined or cancelled card, which nobody documents. The
// answer decides whether a charge may ever be approved by itself. No server
// hears of any of it. Delete this folder after the tests (CLAUDE.md
// "InfinitePay return test").

export default function InfinitePayTestRoute() {
  const user = useUser()
  if (!ownsCompany(user))
    return (
      <Page title="Sem acesso">
        <NoAccess />
      </Page>
    )
  return <InfinitePayTest />
}

/** The tries of this browser; coming back on screen is written on the open one. */
function useAttempts() {
  const [attempts, setAttempts] = useState(savedAttempts)
  const [returns, setReturns] = useState(savedReturns)
  // Read again before each change: another tab may have saved since.
  const change = (update: (saved: Attempt[]) => Attempt[]) => {
    const next = update(savedAttempts())
    saveAttempts(next)
    setAttempts(next)
  }
  useEffect(() => {
    const onScreen = () => {
      if (document.visibilityState !== "visible") return
      const now = new Date().toISOString()
      const next = savedAttempts().map((attempt) => ({
        ...attempt,
        backAt: attempt.backAt ?? now,
      }))
      saveAttempts(next)
      setAttempts(next)
      setReturns(savedReturns())
    }
    onScreen()
    document.addEventListener("visibilitychange", onScreen)
    return () => document.removeEventListener("visibilitychange", onScreen)
  }, [])
  return { attempts, returns, change }
}

function InfinitePayTest() {
  const { attempts, returns, change } = useAttempts()
  const { onPhone } = useChargeServices()
  // An `order_id` leaves once: the same one twice would be two charges that
  // can't be told apart.
  const open = (orderId: string) => {
    if (savedAttempts().some((attempt) => attempt.orderId === orderId))
      return false
    change((saved) => [
      {
        orderId,
        openedAt: new Date().toISOString(),
        backAt: null,
        said: null,
        page: null,
      },
      ...saved,
    ])
    return true
  }
  const mark = (orderId: string, answer: Partial<Attempt>) =>
    change((saved) =>
      saved.map((attempt) =>
        attempt.orderId === orderId ? { ...attempt, ...answer } : attempt
      )
    )
  return (
    <Page
      title="Teste temporário"
      description="Para descobrir o que o InfinitePay manda de volta depois de cada cobrança."
      back={{ to: paths.account.root.getHref(), label: "Conta" }}
    >
      <Warnings onPhone={onPhone} />
      <ol className="flex flex-col gap-4">
        {SCENARIOS.map((scenario) => (
          <li key={scenario.code}>
            <ScenarioCard
              scenario={scenario}
              attempts={attempts.filter(
                ({ orderId }) =>
                  readTestOrderId(orderId)?.scenario.code === scenario.code
              )}
              returns={returns}
              onOpen={open}
              onMark={mark}
            />
          </li>
        ))}
      </ol>
      {attempts.length > 0 && (
        <section className="flex flex-col gap-2 border-t pt-6">
          <CopyButton
            text={attemptsText(attempts, returns, thisBrowser())}
            label="Copiar todos os testes"
            copiedLabel="Testes copiados"
          />
          <EraseButton what="os testes" onErase={() => change(() => [])} />
        </section>
      )}
    </Page>
  )
}

function Warnings({ onPhone }: { onPhone: boolean }) {
  return (
    <div className="flex flex-col gap-2 rounded-2xl border px-4 py-3 text-base">
      <p className="font-medium">
        Se o cartão aprovar, é uma cobrança de verdade de R$ 1,00.
      </p>
      <p>
        Vale para qualquer teste daqui. Devolva depois, à mão, no app do
        InfinitePay. Nenhuma venda ou cobrança é criada no StockShift.
      </p>
      {!onPhone && (
        <p>Abra esta página no celular que tem o InfinitePay para testar.</p>
      )}
    </div>
  )
}
