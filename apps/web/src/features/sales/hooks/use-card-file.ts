import { useState } from "react"

import { companyToday } from "@/utils/expiry"

import { readCardFile, type CardReading } from "../utils/old-debt-card"

type ChosenFile = {
  /** Grows with every file: each is a draft of its own. */
  draft: number
  name: string
  reading: CardReading
}

/**
 * The card file she chose, read and checked here in the browser. Nothing
 * of it is sent or kept: leaving the page forgets it.
 *
 * @example const file = useCardFile(); <CardFilePicker chosen={file.chosen} onChoose={file.choose} />
 */
export function useCardFile() {
  const [chosen, setChosen] = useState<ChosenFile | null>(null)
  const choose = async (file: File) => {
    const reading = await readCardFile(file, companyToday())
    setChosen((last) => ({
      draft: (last?.draft ?? 0) + 1,
      name: file.name,
      reading,
    }))
  }
  return { chosen, choose, forget: () => setChosen(null) }
}
