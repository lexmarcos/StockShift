import { Delete02Icon, PencilEdit02Icon } from "@hugeicons/core-free-icons"
import { useState } from "react"

import { ActionMenu } from "@/components/action-menu/action-menu"
import { ResponsiveOverlay } from "@/components/responsive-overlay/responsive-overlay"
import { ResponsiveSelect } from "@/components/responsive-select/responsive-select"
import { Button } from "@/components/ui/button"

// Temporary home: a live check of the mobile-first building blocks until the
// router and real screens exist. Open it on a phone and on a desktop.

const WAREHOUSES = [
  { value: "centro", label: "Depósito Centro" },
  { value: "norte", label: "Depósito Norte" },
  { value: "sul", label: "Depósito Sul" },
]

export function App() {
  const [warehouse, setWarehouse] = useState<string | null>(null)
  const [overlay, setOverlay] = useState<"drawer" | "fullscreen" | null>(null)
  const [lastAction, setLastAction] = useState("nenhuma")

  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col gap-6 p-4">
      <h1 className="text-lg font-medium">StockShift · componentes móveis</h1>
      <ResponsiveSelect
        aria-label="Depósito"
        placeholder="Selecione o depósito"
        options={WAREHOUSES}
        value={warehouse}
        onValueChange={setWarehouse}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Última ação: {lastAction}
        </p>
        <ActionMenu
          label="Ações do produto"
          actions={[
            {
              id: "edit",
              label: "Editar",
              icon: PencilEdit02Icon,
              onSelect: () => setLastAction("editar"),
            },
            {
              id: "delete",
              label: "Excluir",
              icon: Delete02Icon,
              destructive: true,
              onSelect: () => setLastAction("excluir"),
            },
          ]}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Button onClick={() => setOverlay("drawer")}>Abrir formulário</Button>
        <Button variant="outline" onClick={() => setOverlay("fullscreen")}>
          Abrir fluxo bloqueante
        </Button>
      </div>
      <ResponsiveOverlay
        open={overlay !== null}
        onOpenChange={(open) => !open && setOverlay(null)}
        fullscreen={overlay === "fullscreen"}
        title={
          overlay === "fullscreen"
            ? "Conferência de inventário"
            : "Novo produto"
        }
        description={
          overlay === "fullscreen"
            ? "Fluxo bloqueante: no celular ocupa a tela toda e fecha só pelo X."
            : "No celular: arraste para baixo ou toque no X para fechar."
        }
        footer={
          <Button size="lg" onClick={() => setOverlay(null)}>
            Salvar
          </Button>
        }
      >
        <p className="text-sm">Conteúdo do formulário.</p>
      </ResponsiveOverlay>
    </main>
  )
}
