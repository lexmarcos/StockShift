import { Download04Icon, Share08Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"

import type { ImageDelivery } from "./image-delivery"
import type { RollImages } from "./use-roll-images"

// Where the browser can't reach the printer: the label images go to the
// Niimbot app through the share sheet, or download where files can't be
// shared.

/** Why there's no "Imprimir na etiquetadora", in one line. */
export function NoBluetoothNote() {
  return (
    <p className="text-base text-muted-foreground">
      Este navegador não fala com a etiquetadora por Bluetooth (no iPhone,
      nenhum navegador fala). Envie as imagens e imprima pelo app da Niimbot.
    </p>
  )
}

/** What went wrong with the images, under the options. */
export function RollImagesNote(props: {
  images: RollImages
  shareError: string | null
}) {
  if (props.images.status === "failed") {
    return (
      <FieldError>
        Não deu para preparar as imagens. Recarregue a página e tente de novo.
      </FieldError>
    )
  }
  return props.shareError ? <FieldError>{props.shareError}</FieldError> : null
}

/**
 * "Enviar imagens para o app da Niimbot" (share sheet) and "Baixar imagens".
 *
 * @example <RollImageActions images={images} delivery={browserImageDelivery} onShareError={setShareError} />
 */
export function RollImageActions(props: {
  images: RollImages
  delivery: ImageDelivery
  onShareError: (message: string | null) => void
}) {
  const [sharing, setSharing] = useState(false)
  const { images, delivery } = props
  if (images.status !== "ready") {
    return (
      <Button size="lg" disabled aria-busy={images.status === "preparing"}>
        {images.status === "preparing" && <Spinner data-icon="inline-start" />}
        Preparando imagens
      </Button>
    )
  }
  const { files } = images
  async function share() {
    setSharing(true)
    props.onShareError(null)
    try {
      await delivery.share(files)
    } catch (error) {
      console.warn("label images share failed", error)
      props.onShareError(
        "Não deu para compartilhar. Use “Baixar imagens” e abra as imagens no app da Niimbot."
      )
    } finally {
      setSharing(false)
    }
  }
  const download = (
    <Button
      size="lg"
      variant={delivery.canShare(files) ? "outline" : "default"}
      onClick={() => delivery.download(files)}
    >
      <HugeiconsIcon icon={Download04Icon} data-icon="inline-start" />
      Baixar imagens
    </Button>
  )
  if (!delivery.canShare(files)) return download
  return (
    <>
      <Button size="lg" disabled={sharing} onClick={() => void share()}>
        <HugeiconsIcon icon={Share08Icon} data-icon="inline-start" />
        Enviar imagens para o app da Niimbot
      </Button>
      {download}
    </>
  )
}
