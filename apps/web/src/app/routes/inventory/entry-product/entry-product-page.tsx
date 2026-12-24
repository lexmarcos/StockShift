import { Alert02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId, type ReactNode } from "react"
import { FormProvider, useWatch } from "react-hook-form"
import { Link } from "react-router"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldGroup } from "@/components/ui/field"
import { paths } from "@/config/paths"
import {
  EntryProductFields,
  SalePriceField,
} from "@/features/catalog/components/entry-product-fields"
import {
  PhotoHintsProvider,
  PhotoReadingLine,
} from "@/features/catalog/components/photo-reading-hints"
import { PhotosField } from "@/features/catalog/components/photos-field"
import type { ReadingHints } from "@/features/catalog/utils/photo-reading-fill"
import { CodeDigits } from "@/features/inventory/components/code-digits"
import {
  CostField,
  ExpiryField,
  LotField,
  QuantityField,
} from "@/features/inventory/components/entry-line-fields"
import { itemProblems } from "@/features/inventory/utils/entry-request"
import { companyToday } from "@/utils/expiry"
import { variantTitle } from "@/utils/variant-words"

import { belowCostWarning, photoReadWords } from "./registration-words"
import type { RegistrationOrigin } from "./saved-registration"
import { useEntryRegistration, type TakenCode } from "./use-entry-registration"

type Registration = ReturnType<typeof useEntryRegistration>

const TITLE = "Produto novo"
const BACK = { to: paths.stock.newEntry.getHref(), label: "Dar entrada" }
const PHOTO_LABELS = {
  legend: "Foto (opcional)",
  camera: "Fotografar o produto",
  gallery: "Escolher da galeria",
}

function Section(props: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-6">
      <h2 id={id} className="text-lg font-medium">
        {props.title}
      </h2>
      {props.children}
    </section>
  )
}

/** "Código 400638133**3931** · lido 2 vezes". */
function CodeLine(props: { code: string | null; reads: number }) {
  if (props.code === null) return "Sem código de barras."
  const reads =
    props.reads === 0
      ? ""
      : ` · lido ${props.reads === 1 ? "1 vez" : `${props.reads} vezes`}`
  return (
    <>
      Código <CodeDigits code={props.code} />
      {reads}
    </>
  )
}

/** Only doubtful readings get a note under their field (no layout jumps). */
function doubtsOnly(hints: ReadingHints): ReadingHints {
  return Object.fromEntries(
    Object.entries(hints).filter(([, strength]) => strength === "uncertain")
  )
}

function PhotoSection({ registration }: { registration: Registration }) {
  const { reading, photos } = registration.product
  return (
    <Section title="Foto">
      <div className="flex flex-col gap-3">
        <PhotosField
          photos={photos}
          labels={PHOTO_LABELS}
          onPhotoAdded={reading.read}
        />
        <PhotoReadingLine
          status={reading.status}
          texts={{
            reading: "Lendo a foto… Enquanto isso, preencha os preços.",
            read: photoReadWords(reading.filled),
          }}
        />
        {registration.photoLost && (
          <p className="text-sm text-muted-foreground">
            A foto não fica guardada no aparelho. Fotografe de novo, se quiser.
          </p>
        )}
      </div>
    </Section>
  )
}

function PriceSection({ registration }: { registration: Registration }) {
  const { line, setLine, submission, product } = registration
  const price = useWatch({
    control: product.form.control,
    name: "variants.0.price",
  })
  const warning = belowCostWarning(price ?? "", line.cost)
  return (
    <Section title="Preços">
      <FieldGroup>
        <SalePriceField />
        <CostField
          value={line.cost}
          hint="Quanto você pagou, como no pedido."
          error={submission.checked ? itemProblems(line).cost : undefined}
          onChange={(cost) => setLine((l) => ({ ...l, cost }))}
        />
        {warning && (
          <Alert>
            <HugeiconsIcon icon={Alert02Icon} aria-hidden />
            <AlertDescription>{warning}</AlertDescription>
          </Alert>
        )}
      </FieldGroup>
    </Section>
  )
}

function LineSection({ registration }: { registration: Registration }) {
  const { line, setLine, submission, product } = registration
  const name = useWatch({ control: product.form.control, name: "name" })
  const problems = submission.checked ? itemProblems(line) : {}
  return (
    <Section title="Nesta entrada">
      <FieldGroup>
        <QuantityField
          value={line.quantity}
          error={problems.quantity}
          subject={name.trim() || TITLE}
          onChange={(quantity) => setLine((l) => ({ ...l, quantity }))}
        />
        <ExpiryField
          value={line.expiry}
          error={problems.expiry}
          today={companyToday()}
          onChange={(expiry) => setLine((l) => ({ ...l, expiry }))}
        />
        <LotField
          value={line.lotCode}
          error={problems.lotCode}
          onChange={(lotCode) => setLine((l) => ({ ...l, lotCode }))}
        />
      </FieldGroup>
    </Section>
  )
}

/** A 409: someone registered this code first; use that product instead. */
function TakenNotice(props: { taken: TakenCode; onUse: () => void }) {
  const { variant } = props.taken
  return (
    <Alert>
      <HugeiconsIcon icon={Alert02Icon} aria-hidden />
      <AlertTitle>
        {variant
          ? `Alguém acabou de cadastrar este código: ${variantTitle(variant)}`
          : "Alguém acabou de cadastrar este código."}
      </AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        {variant ? (
          <Button type="button" variant="outline" onClick={props.onUse}>
            Usar este produto
          </Button>
        ) : (
          "Volte à entrada e escaneie o produto de novo."
        )}
      </AlertDescription>
    </Alert>
  )
}

function RegistrationForm(props: {
  registration: Registration
  formId: string
}) {
  const { registration } = props
  const { product, submission, line, finish } = registration
  const rootError = product.form.formState.errors.root?.message
  const { taken } = submission
  return (
    <form
      id={props.formId}
      ref={submission.container}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void submission.submit()
      }}
      className="flex flex-col gap-10"
    >
      <PhotoSection registration={registration} />
      <Section title="O produto">
        <FieldGroup>
          <EntryProductFields productId={product.productId} />
        </FieldGroup>
      </Section>
      <PriceSection registration={registration} />
      <LineSection registration={registration} />
      {taken && (
        <TakenNotice
          taken={taken}
          onUse={() => taken.variant && finish(taken.variant, "chosen", line)}
        />
      )}
      {rootError && <ErrorAlert message={rootError} />}
    </form>
  )
}

/**
 * "Produto novo" inside the entry: a short page (photo, the product, its
 * prices, its line in this entry) that registers the product and puts it
 * in the entry in one go. "Abrir cadastro completo" leads to the full form
 * for what it lacks (description, características, net content, more
 * photos).
 *
 * @example <EntryProductPage origin={{ code: "4006381333931", name: "" }} resume={false} />
 */
export function EntryProductPage(props: {
  origin: RegistrationOrigin
  resume: boolean
}) {
  const formId = useId()
  const registration = useEntryRegistration(props.origin, props.resume)
  const { product, submission, checking } = registration
  const code = props.origin.code
  if (checking)
    return (
      <Page title={TITLE} back={BACK}>
        <ListSkeleton label="Procurando o código no cadastro" />
      </Page>
    )
  return (
    <Page
      title={TITLE}
      back={BACK}
      description={<CodeLine code={code} reads={registration.reads} />}
      primaryAction={
        <PendingButton
          form={formId}
          pending={submission.submitting}
          label="Cadastrar e incluir na entrada"
          pendingLabel={product.progress ?? "Cadastrando produto"}
        />
      }
    >
      <FormProvider {...product.form}>
        <PhotoHintsProvider
          hints={doubtsOnly(product.reading.hints)}
          brandOnLabel={product.reading.brandOnLabel}
        >
          <RegistrationForm registration={registration} formId={formId} />
        </PhotoHintsProvider>
      </FormProvider>
      <Link
        to={paths.catalog.newProduct.getHref(code ?? undefined, {
          forEntry: true,
        })}
        className="self-start text-base text-link underline-offset-4 hover:underline"
      >
        Abrir cadastro completo (descrição, características, peso, mais fotos)
      </Link>
    </Page>
  )
}
