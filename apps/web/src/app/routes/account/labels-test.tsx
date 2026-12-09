import { Link } from "react-router"

import {
  PrintLabels,
  type PrintableLabel,
} from "@/components/labels/print-labels"
import { groupUnitCode } from "@/components/labels/unit-code"
import { Page } from "@/components/layouts/page"
import { paths } from "@/config/paths"

// Temporary page (paths.account.labelsTest): prints a sheet of labels with
// made-up codes to try the printer, the sheet's alignment and the reader
// before the inventory screens print real ones. Delete with its path.

/** Made-up codes (valid characters, no real check character): never in stock. */
const TEST_LABELS: readonly PrintableLabel[] = [
  {
    code: "7K3QX9A",
    productName: "Kaiak Aventura",
    variantLabel: "Desodorante colônia 100 ml",
    expiresOn: "2027-03-31",
    lotCode: "L2201A",
  },
  {
    code: "ABCDEFG",
    productName: "Loção hidratante Ekos Açaí",
    variantLabel: "400 ml",
    expiresOn: "2026-11-30",
  },
  {
    code: "HJKMNPQ",
    productName: "Malbec Gold",
    expiresOn: "2028-01-15",
    lotCode: "MB0925",
  },
  {
    code: "RSTUVWX",
    productName: "Batom matte Rosé Quartzo",
    variantLabel: "3,6 g",
  },
  {
    code: "2345678",
    productName: "Óleo trifásico Ekos Maracujá",
    variantLabel: "200 ml",
    expiresOn: "2027-08-01",
  },
  {
    code: "YZ9876K",
    productName: "Perfume Eudora Siàge",
    expiresOn: "2029-12-31",
  },
]

export default function LabelsTestRoute() {
  return (
    <Page
      title="Testar etiquetas"
      description="Imprima uma folha de etiquetas de teste e leia com a câmera. Página de teste."
      back={{ to: paths.account.root.getHref(), label: "Conta" }}
      primaryAction={
        <PrintLabels labels={TEST_LABELS} fileName="etiquetas-teste" />
      }
    >
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-base">
        <li>Toque em “Imprimir etiquetas”, escolha a folha e gere o PDF.</li>
        <li>Imprima em tamanho real (100%), sem “Ajustar à página”.</li>
        <li>
          Abra{" "}
          <Link
            to={paths.account.scannerTest.getHref()}
            className="text-link underline underline-offset-4"
          >
            Testar leitor
          </Link>{" "}
          e aponte a câmera para cada etiqueta: deve aparecer “SS1:” e o código.
        </li>
      </ol>
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">
          Códigos de teste
        </h2>
        <ul className="flex flex-col overflow-hidden rounded-2xl border">
          {TEST_LABELS.map((label) => (
            <li
              key={label.code}
              className="flex flex-col gap-1 border-b px-4 py-3 last:border-b-0"
            >
              <span className="font-mono text-base font-medium">
                {groupUnitCode(label.code).join(" ")}
              </span>
              <span className="text-sm text-muted-foreground">
                {label.productName}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </Page>
  )
}
