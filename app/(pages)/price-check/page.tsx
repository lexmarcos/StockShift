import type { Metadata } from "next";
import { PageClient } from "./page.client";

export const metadata: Metadata = {
  title: "Consultar Preço | StockShift",
  description: "Leia o código de barras e veja o valor de compra e de venda.",
};

export default function Page() {
  return <PageClient />;
}
