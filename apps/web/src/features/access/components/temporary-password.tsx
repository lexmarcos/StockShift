import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import { Button } from "@/components/ui/button"

type CopyState = "idle" | "copied" | "failed"

/**
 * Copies `text`; false when the browser can't (no Clipboard API over plain
 * HTTP on a LAN address, or permission refused).
 *
 * @example if (!(await copyText(password))) showManualHint()
 */
export async function copyText(text: string): Promise<boolean> {
  if (!("clipboard" in navigator)) return false
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/**
 * The one time a temporary password is shown (CLAUDE.md "Temporary
 * passwords"): large, selectable, with a copy button and what happens next.
 * The caller keeps it only in component state and drops it on close.
 *
 * @example <TemporaryPassword password={temporary} personName="Ana Souza" />
 */
export function TemporaryPassword({
  password,
  personName,
}: {
  password: string
  personName: string
}) {
  const [copy, setCopy] = useState<CopyState>("idle")
  const onCopy = async () =>
    setCopy((await copyText(password)) ? "copied" : "failed")
  return (
    <div className="flex flex-col gap-4">
      <p className="text-base">Senha temporária de {personName}</p>
      <p className="rounded-2xl border border-dashed px-4 py-5 text-center font-mono text-2xl tracking-wider break-all select-all">
        {password}
      </p>
      <Button variant="outline" size="lg" onClick={() => void onCopy()}>
        <HugeiconsIcon
          icon={copy === "copied" ? Tick02Icon : Copy01Icon}
          data-icon="inline-start"
          aria-hidden
        />
        {copy === "copied" ? "Senha copiada" : "Copiar senha"}
      </Button>
      {copy === "failed" && (
        <p role="alert" className="text-base text-destructive">
          Não deu para copiar neste navegador. Toque na senha, selecione e
          copie.
        </p>
      )}
      <p className="text-base text-muted-foreground">
        Ela não aparece de novo. Entregue a {personName}: no primeiro acesso, a
        senha temporária é trocada por uma senha própria.
      </p>
    </div>
  )
}
