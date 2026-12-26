import { Alert02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId } from "react"
import { FormProvider, useWatch } from "react-hook-form"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { ListSkeleton } from "@/components/feedback/list-states"
import { Page } from "@/components/layouts/page"
import { PendingButton } from "@/components/overlay-task/overlay-buttons"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldGroup } from "@/components/ui/field"
import { paths } from "@/config/paths"
import type { RenderScanButton } from "@/features/catalog/components/barcode-list"
import { useBarcodeFieldScanner } from "@/features/catalog/components/barcode-scan"
import { PhotoHintsProvider } from "@/features/catalog/components/photo-reading-hints"
import {
  ProductFormFields,
  ProductFormSection,
} from "@/features/catalog/components/product-form-fields"
import { entryVariation } from "@/features/catalog/utils/entry-product-form"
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

import { belowCostWarning, lineVariationWords } from "./registration-words"
import type { RegistrationOrigin } from "./saved-registration"
import {
  SUBMIT_LABEL,
  useEntryRegistration,
  type TakenCode,
} from "./use-entry-registration"

type Registration = ReturnType<typeof useEntryRegistration>

const TITLE = "Produto novo"
const BACK = { to: paths.stock.newEntry.getHref(), label: "Dar entrada" }
const PHOTO_LOST =
  "A foto não fica guardada no aparelho. Fotografe de novo, se quiser."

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

/** The row the line is of, as it is now: its price, and its name when there are others. */
function useLineVariation(registration: Registration) {
  const { control } = registration.product.form
  const [hasVariants, variants] = useWatch({
    control,
    name: ["hasVariants", "variants"],
  })
  const { index, byCode } = entryVariation(variants, registration.code)
  const row = variants[index]
  const label = row?.label.trim() || `Variação ${index + 1}`
  return {
    price: row?.price ?? "",
    note:
      hasVariants && variants.length > 1
        ? lineVariationWords(label, byCode)
        : null,
  }
}

/** The item she holds: how many came, what each cost, expiry and lot. */
function LineSection({ registration }: { registration: Registration }) {
  const { line, setLine, submission, product } = registration
  const name = useWatch({ control: product.form.control, name: "name" })
  const variation = useLineVariation(registration)
  const warning = belowCostWarning(variation.price, line.cost)
  const problems = submission.checked ? itemProblems(line) : {}
  return (
    <ProductFormSection title="Nesta entrada">
      {variation.note && <p className="text-base">{variation.note}</p>}
      <FieldGroup>
        <QuantityField
          value={line.quantity}
          error={problems.quantity}
          subject={name.trim() || TITLE}
          onChange={(quantity) => setLine((l) => ({ ...l, quantity }))}
        />
        <CostField
          value={line.cost}
          hint="Quanto você pagou, como no pedido."
          error={problems.cost}
          onChange={(cost) => setLine((l) => ({ ...l, cost }))}
        />
        {warning && (
          <Alert>
            <HugeiconsIcon icon={Alert02Icon} aria-hidden />
            <AlertDescription>{warning}</AlertDescription>
          </Alert>
        )}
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
    </ProductFormSection>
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
  renderScanButton: RenderScanButton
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
      <ProductFormFields
        photos={product.photos}
        reading={product.reading}
        photoNote={registration.photoLost ? PHOTO_LOST : null}
        productId={product.productId}
        renderScanButton={props.renderScanButton}
      />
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
 * "Produto novo" inside the entry: the whole product form, then this
 * item's line in the entry (quantity, cost, expiry, lot), saved in one go.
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
  const { renderScanButton, scanner } = useBarcodeFieldScanner()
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
          label={SUBMIT_LABEL}
          pendingLabel={product.progress ?? "Cadastrando produto"}
        />
      }
    >
      <FormProvider {...product.form}>
        <PhotoHintsProvider
          hints={product.reading.hints}
          brandOnLabel={product.reading.brandOnLabel}
        >
          <RegistrationForm
            registration={registration}
            formId={formId}
            renderScanButton={renderScanButton}
          />
        </PhotoHintsProvider>
      </FormProvider>
      {/* Outside the <form>: its own "Usar código" submit would bubble. */}
      {scanner}
    </Page>
  )
}
