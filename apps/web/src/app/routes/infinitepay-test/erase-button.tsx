import { useState } from "react"

import { Button } from "@/components/ui/button"

/**
 * "Apagar", asked twice in place: what is erased can't come back.
 *
 * @example <EraseButton what="os retornos" onErase={erase} />
 */
export function EraseButton(props: { what: string; onErase: () => void }) {
  const [asking, setAsking] = useState(false)
  if (!asking)
    return (
      <Button variant="ghost" size="lg" onClick={() => setAsking(true)}>
        Apagar
      </Button>
    )
  return (
    <div className="flex flex-col gap-2">
      <p role="alert" className="text-base">
        Apagar {props.what} deste navegador? Copie antes, se ainda não enviou.
      </p>
      <Button
        variant="destructive"
        size="lg"
        onClick={() => {
          setAsking(false)
          props.onErase()
        }}
      >
        Sim, apagar
      </Button>
      <Button variant="outline" size="lg" onClick={() => setAsking(false)}>
        Cancelar
      </Button>
    </div>
  )
}
