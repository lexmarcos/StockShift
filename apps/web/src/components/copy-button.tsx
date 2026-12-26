import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { copyText } from "@/lib/clipboard"

/**
 * Copies `text` whole and says so on the button. Where the browser can't
 * copy (plain HTTP on a LAN address), the text shows selectable, to copy by
 * hand.
 *
 * @example <CopyButton text={receiptText(receipt)} label="Copiar texto" copiedLabel="Texto copiado" />
 */
export function CopyButton(props: {
  text: string
  label: string
  copiedLabel: string
  /** Which one, when the page has several: read aloud after the label. */
  about?: string
}) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle")
  const onCopy = async () =>
    setCopy((await copyText(props.text)) ? "copied" : "failed")
  return (
    <div className="flex flex-col gap-2">
      <Button variant="outline" size="lg" onClick={() => void onCopy()}>
        <HugeiconsIcon
          icon={copy === "copied" ? Tick02Icon : Copy01Icon}
          data-icon="inline-start"
          aria-hidden
        />
        {copy === "copied" ? props.copiedLabel : props.label}
        {props.about && <span className="sr-only">: {props.about}</span>}
      </Button>
      {copy === "failed" && (
        <>
          <p role="alert" className="text-base text-destructive">
            Não deu para copiar neste navegador. Selecione o texto abaixo e
            copie.
          </p>
          <p className="rounded-2xl border border-dashed px-4 py-3 text-base break-words whitespace-pre-wrap select-all">
            {props.text}
          </p>
        </>
      )}
    </div>
  )
}
