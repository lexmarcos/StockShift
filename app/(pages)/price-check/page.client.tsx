"use client";

import { usePriceCheckModel } from "./price-check.model";
import { PriceCheckView } from "./price-check.view";

export function PageClient() {
  const model = usePriceCheckModel();

  return <PriceCheckView {...model} />;
}
