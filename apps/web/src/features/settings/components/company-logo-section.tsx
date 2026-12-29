import { ImageAdd02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useId, useRef, useState, type ChangeEvent } from "react"

import { ErrorAlert } from "@/components/feedback/error-alert"
import { DeleteOverlay } from "@/components/overlay-task/delete-overlay"
import type { OverlayTaskProps } from "@/components/overlay-task/overlay-task"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useOverlayTask } from "@/hooks/use-overlay-task"
import { companyLogoSrc } from "@/lib/company-logo"
import { useShowToast } from "@/lib/toasts"
import type { CompanyLogo } from "@/types/api"

import { useRemoveCompanyLogo } from "../api/remove-company-logo"
import { useSendCompanyLogo } from "../api/send-company-logo"
import {
  LOGO_TYPES,
  logoErrorMessage,
  logoFileProblem,
} from "../utils/logo-file"

/** The logo over white in either theme: how the paper shows it. */
function LogoPreview({ logo }: { logo: CompanyLogo }) {
  const [broken, setBroken] = useState(false)
  if (broken)
    return (
      <ErrorAlert message="Não deu para mostrar a logo. Recarregue a página; se continuar assim, troque a imagem." />
    )
  return (
    <div className="flex w-full max-w-sm items-center justify-center rounded-2xl border bg-white p-4">
      <img
        src={companyLogoSrc(logo)}
        alt="Logo da empresa"
        width={logo.width}
        height={logo.height}
        className="h-auto max-h-32 w-auto max-w-full"
        onError={() => setBroken(true)}
      />
    </div>
  )
}

function RemoveLogoOverlay(overlay: OverlayTaskProps) {
  const notify = useShowToast()
  const remove = useRemoveCompanyLogo({
    mutationConfig: {
      onSuccess: () => {
        overlay.onOpenChange(false)
        notify({ tone: "success", title: "Logo removida" })
      },
    },
  })
  return (
    <DeleteOverlay
      {...overlay}
      title="Remover a logo?"
      description="Os próximos recibos saem só com o nome da empresa."
      confirmLabel="Remover logo"
      pendingLabel="Removendo logo"
      pending={remove.isPending}
      error={remove.isError ? logoErrorMessage(remove.error) : null}
      onConfirm={() => remove.mutate()}
    />
  )
}

/** Checks the picked file, sends it, and holds what went wrong with it. */
function useLogoUpload() {
  const [problem, setProblem] = useState<string | null>(null)
  const notify = useShowToast()
  const send = useSendCompanyLogo({
    mutationConfig: {
      onSuccess: () => notify({ tone: "success", title: "Logo salva" }),
    },
  })
  function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Emptied so that picking the same file again fires another change.
    event.target.value = ""
    if (!file) return
    const refused = logoFileProblem(file)
    setProblem(refused)
    send.reset()
    if (!refused) send.mutate(file)
  }
  const failure = send.isError ? logoErrorMessage(send.error) : null
  return { pick, pending: send.isPending, problem: problem ?? failure }
}

function UploadButton(props: {
  hasLogo: boolean
  pending: boolean
  onClick: () => void
}) {
  const idle = props.hasLogo ? "Trocar logo" : "Enviar logo"
  return (
    <Button
      size="lg"
      variant="outline"
      disabled={props.pending}
      aria-busy={props.pending}
      onClick={props.onClick}
    >
      {props.pending ? (
        <Spinner data-icon="inline-start" />
      ) : (
        <HugeiconsIcon icon={ImageAdd02Icon} data-icon="inline-start" />
      )}
      {props.pending ? "Enviando logo" : idle}
    </Button>
  )
}

/**
 * "Logo da empresa" in Configurações: saved as soon as it is picked, apart
 * from "Salvar configurações" (a file isn't a choice to review).
 *
 * @example <CompanyLogoSection logo={settings.logo ?? null} />
 */
export function CompanyLogoSection({ logo }: { logo: CompanyLogo | null }) {
  const headingId = useId()
  const input = useRef<HTMLInputElement>(null)
  const { pick, pending, problem } = useLogoUpload()
  const { task, key, start, overlay } = useOverlayTask<"remove">()
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-lg font-medium">
        Logo da empresa
      </h2>
      <p className="text-base text-muted-foreground">
        Sai no topo dos recibos em PDF. JPG ou PNG, até 2 MB.
      </p>
      {/* Another logo is another image: it gets its own chance to load. */}
      {logo && <LogoPreview key={logo.id} logo={logo} />}
      <input
        ref={input}
        type="file"
        accept={LOGO_TYPES.join(",")}
        aria-label="Escolher a imagem da logo"
        className="hidden"
        onChange={pick}
      />
      <div className="flex flex-wrap gap-2">
        <UploadButton
          hasLogo={logo !== null}
          pending={pending}
          onClick={() => input.current?.click()}
        />
        {logo && (
          <Button
            size="lg"
            variant="ghost"
            disabled={pending}
            onClick={() => start("remove")}
          >
            Remover logo
          </Button>
        )}
      </div>
      {problem && <ErrorAlert message={problem} />}
      {task && <RemoveLogoOverlay key={key} {...overlay} />}
    </section>
  )
}
