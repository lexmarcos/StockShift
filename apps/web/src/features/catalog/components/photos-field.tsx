import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Camera01Icon,
  Delete02Icon,
  Image01Icon,
  StarIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useRef, useState, type ChangeEvent } from "react"

import {
  ActionMenu,
  type MenuAction,
} from "@/components/action-menu/action-menu"
import { ErrorAlert } from "@/components/feedback/error-alert"
import { Button } from "@/components/ui/button"
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { useCoarsePointer } from "@/hooks/use-device-traits"

import type { PhotoList } from "../hooks/use-save-product"
import {
  ACCEPTED_PHOTO_TYPES,
  MAX_PHOTOS,
  preparePhoto,
} from "../utils/prepare-photo"
import type { PhotoItem } from "../utils/product-save-plan"
import { photoSrc } from "./product-thumb"

const TILE = 104

let photoSequence = 0

/** Moves the item at `from` to `to` (bounded). */
export function movePhoto(
  items: readonly PhotoItem[],
  from: number,
  to: number
): PhotoItem[] {
  const next = [...items]
  const [moved] = next.splice(from, 1)
  if (!moved) return next
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved)
  return next
}

function photoActions(
  index: number,
  count: number,
  photos: PhotoList
): MenuAction[] {
  const move = (to: number) =>
    photos.set((items) => movePhoto(items, index, to))
  const actions: MenuAction[] = []
  if (index > 0) {
    actions.push({
      id: "cover",
      label: "Usar como capa",
      icon: StarIcon,
      onSelect: () => move(0),
    })
    actions.push({
      id: "left",
      label: "Mover para a esquerda",
      icon: ArrowLeft01Icon,
      onSelect: () => move(index - 1),
    })
  }
  if (index < count - 1)
    actions.push({
      id: "right",
      label: "Mover para a direita",
      icon: ArrowRight01Icon,
      onSelect: () => move(index + 1),
    })
  actions.push({
    id: "remove",
    label: "Remover foto",
    icon: Delete02Icon,
    destructive: true,
    onSelect: () =>
      photos.set((items) => {
        const gone = items[index]
        if (gone?.kind === "new") URL.revokeObjectURL(gone.previewUrl)
        return items.filter((_, i) => i !== index)
      }),
  })
  return actions
}

function PhotoTile(props: {
  item: PhotoItem
  index: number
  photos: PhotoList
}) {
  const { item, index, photos } = props
  const src = item.kind === "saved" ? photoSrc(item.photo) : item.previewUrl
  const name = index === 0 ? "Capa" : `Foto ${index + 1}`
  return (
    <li className="flex flex-col gap-1" style={{ width: TILE }}>
      <div className="relative">
        <img
          src={src}
          alt={name}
          width={TILE}
          height={TILE}
          className="rounded-xl bg-muted object-cover"
          style={{ width: TILE, height: TILE }}
        />
        <div className="absolute top-1 right-1 rounded-full bg-background/90">
          <ActionMenu
            label={`Ações da ${name.toLowerCase()}`}
            actions={photoActions(index, photos.items.length, photos)}
          />
        </div>
      </div>
      <span className="text-sm font-medium">{index === 0 ? "Capa" : " "}</span>
      {item.kind === "new" && item.error && (
        <span className="text-sm text-destructive">{item.error}</span>
      )}
    </li>
  )
}

function usePhotoPicker(
  photos: PhotoList,
  onPhotoAdded?: (photo: Blob) => void
) {
  const [preparing, setPreparing] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])]
    event.target.value = ""
    const room = MAX_PHOTOS - photos.items.length
    const found: string[] =
      files.length > room
        ? [
            `Cada produto pode ter até ${MAX_PHOTOS} fotos. ${files.length - room} ficaram de fora.`,
          ]
        : []
    setPreparing(true)
    const added: PhotoItem[] = []
    for (const file of files.slice(0, Math.max(0, room))) {
      const prepared = await preparePhoto(file)
      if (!prepared.ok) found.push(prepared.message)
      else {
        photoSequence += 1
        added.push({
          kind: "new",
          key: `new-photo-${photoSequence}`,
          file: prepared.blob,
          previewUrl: URL.createObjectURL(prepared.blob),
        })
      }
    }
    photos.set((items) => [...items, ...added])
    setProblems(found)
    setPreparing(false)
    // One photo per pick is enough to read the product; the first one.
    const first = added[0]
    if (first?.kind === "new") onPhotoAdded?.(first.file)
  }
  return { pick, preparing, problems }
}

/** The field's words; a page may name the buttons for its own task. */
export type PhotosFieldLabels = {
  legend: string
  camera: string
  /** The gallery button on touch screens (computers say "Adicionar fotos"). */
  gallery: string
}

const PHOTOS_FIELD_LABELS: PhotosFieldLabels = {
  legend: "Fotos (opcional)",
  camera: "Tirar foto",
  gallery: "Escolher da galeria",
}

/**
 * Up to 8 photos: take one with the camera or pick from the gallery; the
 * first is the cover. Each photo's menu sets it as cover, moves it or
 * removes it (all saved with the product). Type and size are checked here
 * (big camera photos are scaled down) with the reason in pt-BR.
 *
 * @example <PhotosField photos={photos} />
 * @example <PhotosField photos={photos} labels={{ legend: "Foto (opcional)", camera: "Fotografar o produto", gallery: "Escolher da galeria" }} />
 */
export function PhotosField({
  photos,
  onPhotoAdded,
  labels = PHOTOS_FIELD_LABELS,
}: {
  photos: PhotoList
  /** Called with the first photo of each pick, already compressed. */
  onPhotoAdded?: (photo: Blob) => void
  labels?: PhotosFieldLabels
}) {
  const coarse = useCoarsePointer()
  const camera = useRef<HTMLInputElement>(null)
  const gallery = useRef<HTMLInputElement>(null)
  const { pick, preparing, problems } = usePhotoPicker(photos, onPhotoAdded)
  const full = photos.items.length >= MAX_PHOTOS
  const accept = ACCEPTED_PHOTO_TYPES.join(",")
  return (
    <FieldSet className="gap-3">
      <FieldLegend variant="label">{labels.legend}</FieldLegend>
      <FieldDescription>
        {photos.items.length} de {MAX_PHOTOS}. A primeira é a capa. JPEG, PNG ou
        WebP.
      </FieldDescription>
      {photos.items.length > 0 && (
        <ul aria-label="Fotos" className="flex flex-wrap gap-3">
          {photos.items.map((item, index) => (
            <PhotoTile
              key={item.key}
              item={item}
              index={index}
              photos={photos}
            />
          ))}
        </ul>
      )}
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="Tirar foto com a câmera"
        className="hidden"
        onChange={(e) => void pick(e)}
      />
      <input
        ref={gallery}
        type="file"
        accept={accept}
        multiple
        aria-label="Escolher fotos da galeria"
        className="hidden"
        onChange={(e) => void pick(e)}
      />
      <div className="flex flex-wrap gap-2">
        {coarse && (
          <Button
            type="button"
            variant="outline"
            disabled={full || preparing}
            onClick={() => camera.current?.click()}
          >
            <HugeiconsIcon
              icon={Camera01Icon}
              data-icon="inline-start"
              aria-hidden
            />
            {labels.camera}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={full || preparing}
          onClick={() => gallery.current?.click()}
        >
          <HugeiconsIcon
            icon={Image01Icon}
            data-icon="inline-start"
            aria-hidden
          />
          {coarse ? labels.gallery : "Adicionar fotos"}
        </Button>
        {preparing && (
          <output className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Preparando fotos
          </output>
        )}
      </div>
      {problems.map((problem) => (
        <ErrorAlert key={problem} message={problem} />
      ))}
    </FieldSet>
  )
}
