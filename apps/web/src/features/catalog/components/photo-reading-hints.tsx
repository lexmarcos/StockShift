import { createContext, useContext, type ReactNode } from "react"

import { Spinner } from "@/components/ui/spinner"

import type { PhotoReadingStatus } from "../hooks/use-photo-reading"
import type {
  HintField,
  HintStrength,
  ReadingHints,
} from "../utils/photo-reading-fill"

type PhotoHints = { hints: ReadingHints; brandOnLabel: string | null }

const PhotoHintsContext = createContext<PhotoHints>({
  hints: {},
  brandOnLabel: null,
})

/**
 * Gives the form's fields the hints of the last photo reading.
 *
 * @example <PhotoHintsProvider hints={reading.hints} brandOnLabel={reading.brandOnLabel}>…</PhotoHintsProvider>
 */
export function PhotoHintsProvider(
  props: PhotoHints & { children: ReactNode }
) {
  const { hints, brandOnLabel } = props
  return (
    <PhotoHintsContext value={{ hints, brandOnLabel }}>
      {props.children}
    </PhotoHintsContext>
  )
}

const HINT_TEXT: Record<HintStrength, string> = {
  read: "Lido da foto, confira.",
  uncertain: "Lido da foto, mas pode estar errado. Confira.",
}

function HintText(props: { id: string; strength: HintStrength }) {
  // Stronger by weight and color, and by its words: never color alone.
  const tone =
    props.strength === "uncertain"
      ? "text-sm font-medium text-foreground"
      : "text-sm text-muted-foreground"
  return (
    <p id={props.id} className={tone}>
      {HINT_TEXT[props.strength]}
    </p>
  )
}

/**
 * The hint line of `field`, for `FormField note`; undefined without one.
 *
 * @example <FormField note={usePhotoHintNote("name")} … />
 */
export function usePhotoHintNote(
  field: HintField
): ((id: string) => ReactNode) | undefined {
  const strength = useContext(PhotoHintsContext).hints[field]
  if (!strength) return undefined
  return (id) => <HintText id={id} strength={strength} />
}

/**
 * "Na foto: Eudora (marca não cadastrada)" while the brand read on the
 * package is one she hasn't registered and no brand is chosen.
 */
export function useBrandOnLabelNote(): ((id: string) => ReactNode) | undefined {
  const brand = useContext(PhotoHintsContext).brandOnLabel
  if (!brand) return undefined
  return (id) => (
    <p id={id} className="text-sm text-muted-foreground">
      Na foto: {brand} (marca não cadastrada)
    </p>
  )
}

/** The line's words by status; "idle" says nothing, and so does "read" here. */
export type PhotoReadingTexts = Partial<Record<PhotoReadingStatus, string>>

const STATUS_TEXT: PhotoReadingTexts = {
  reading: "Lendo a foto…",
  failed: "Não consegui ler a foto. Preencha à mão.",
  limited:
    "Muitas fotos lidas nesta hora. Preencha à mão ou espere um pouco para ler outra.",
}

/**
 * The reading's state in one quiet line near the top of the form, in a
 * live region that's always there so screen readers hear each change.
 *
 * @example <PhotoReadingLine status={reading.status} />
 * @example <PhotoReadingLine status={reading.status} texts={{ read: "Nome lido da foto. Confira." }} />
 */
export function PhotoReadingLine({
  status,
  texts,
}: {
  status: PhotoReadingStatus
  /** A page's own words, over the defaults ("Produto novo" in the entry). */
  texts?: PhotoReadingTexts
}) {
  return (
    <output
      aria-live="polite"
      className="flex items-center gap-2 text-sm text-muted-foreground empty:sr-only"
    >
      {status === "reading" && <Spinner />}
      {texts?.[status] ?? STATUS_TEXT[status]}
    </output>
  )
}
