import { useRef, type ChangeEvent } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { Button } from "@/components/ui/button"

import type { CardRefusal } from "../utils/old-debt-card"

/**
 * Chooses one card file (.json) from the device; after a refused one, says
 * which file and why, with what to look at in it.
 *
 * @example <CardFilePicker refused={null} onChoose={(file) => void choose(file)} />
 */
export function CardFilePicker(props: {
  refused: { fileName: string; refusal: CardRefusal } | null
  onChoose: (file: File) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const [file] = event.target.files ?? []
    // Emptied, so the same file fires again once it was fixed.
    event.target.value = ""
    if (file) props.onChoose(file)
  }
  return (
    <div className="flex flex-col items-start gap-4">
      {props.refused && <Refused {...props.refused} />}
      <p className="text-base text-muted-foreground">
        Escolha o arquivo .json de uma ficha de papel. Você confere tudo antes
        de registrar.
      </p>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        aria-label="Arquivo da ficha"
        className="hidden"
        onChange={pick}
      />
      <Button size="lg" onClick={() => input.current?.click()}>
        {props.refused ? "Escolher outro arquivo" : "Escolher arquivo"}
      </Button>
    </div>
  )
}

function Refused(props: { fileName: string; refusal: CardRefusal }) {
  const { reason, details } = props.refusal
  return (
    <div className="flex w-full flex-col gap-3">
      <p className="text-base break-all">Arquivo: {props.fileName}</p>
      <ErrorAlert message={reason} />
      {details.length > 0 && (
        <ul
          aria-label="O que conferir na ficha"
          className="flex list-disc flex-col gap-1 pl-5 text-base"
        >
          {details.map((detail, at) => (
            // Never reordered, and two may say the same.
            <li key={at}>{detail}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
