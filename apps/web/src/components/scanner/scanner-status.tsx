import { Alert02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

import type { ScannerStatus } from "./use-barcode-scanner"

type Problem = Exclude<ScannerStatus, "starting" | "scanning">

type ProblemCopy = { title: string; steps: string[]; canRetry: boolean }

// Each problem says what happened and the way out; "Digitar código" is
// always offered below these messages.
const PROBLEM_COPY: Record<Problem, ProblemCopy> = {
  denied: {
    title: "A câmera está bloqueada para o StockShift.",
    steps: [
      "No iPhone: abra Ajustes › Safari › Câmera e escolha “Permitir” (ou toque em “aA” na barra de endereço › Ajustes do Site).",
      "No Android: toque no cadeado ao lado do endereço › Permissões › Câmera › Permitir. No app instalado: segure o ícone › Informações do app › Permissões.",
      "Depois, toque em “Tentar de novo”.",
    ],
    canRetry: true,
  },
  "no-camera": {
    title: "Nenhuma câmera encontrada neste aparelho.",
    steps: ["Toque em “Digitar código” e digite o que está impresso."],
    canRetry: true,
  },
  busy: {
    title: "A câmera parou ou está sendo usada por outro app.",
    steps: ["Feche o outro app que usa a câmera e toque em “Tentar de novo”."],
    canRetry: true,
  },
  insecure: {
    title: "A câmera só funciona em conexão segura.",
    steps: [
      "Abra o StockShift pelo endereço que começa com https:// ou digite o código.",
    ],
    canRetry: false,
  },
  unsupported: {
    title: "Este navegador não consegue ler códigos pela câmera.",
    steps: ["Atualize o navegador ou digite o código."],
    canRetry: false,
  },
}

/**
 * Camera starting: shows at once, over the still-empty video. The first time
 * the browser asks for permission meanwhile, so say what to answer.
 */
export function ScannerStarting() {
  return (
    <output className="flex flex-col items-center gap-2 px-6 text-center text-base">
      <span className="flex items-center gap-2">
        <Spinner className="size-5" />
        Abrindo a câmera…
      </span>
      <span className="text-muted-foreground">
        Se o celular perguntar, toque em “Permitir”.
      </span>
    </output>
  )
}

type ScannerProblemProps = { problem: Problem; onRetry: () => void }

/**
 * Why there is no camera picture, and how to fix it.
 *
 * @example <ScannerProblem problem="denied" onRetry={scanner.retry} />
 */
export function ScannerProblem({ problem, onRetry }: ScannerProblemProps) {
  const copy = PROBLEM_COPY[problem]
  return (
    <div role="alert" className="flex flex-col items-start gap-3 text-base">
      <p className="flex items-start gap-2 font-medium">
        <HugeiconsIcon
          icon={Alert02Icon}
          className="mt-0.5 size-5 shrink-0"
          aria-hidden
        />
        {copy.title}
      </p>
      {copy.steps.map((step) => (
        <p key={step} className="text-muted-foreground">
          {step}
        </p>
      ))}
      {copy.canRetry && (
        <Button variant="outline" size="lg" onClick={onRetry}>
          Tentar de novo
        </Button>
      )}
    </div>
  )
}

export function isProblem(status: ScannerStatus): status is Problem {
  return status !== "starting" && status !== "scanning"
}
