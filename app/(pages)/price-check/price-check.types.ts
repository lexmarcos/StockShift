import type { UseFormReturn } from "react-hook-form";
import type { BarcodeScannerDetectedCode } from "@/components/product/barcode-scanner.types";
import type { PriceCheckFormData } from "./price-check.schema";

/** A batch as `GET /api/batches/warehouses/{id}/products/{id}/batches` sends it. */
export interface PriceCheckBatch {
  id: string;
  batchCode: string | null;
  quantity: number;
  costPrice: number | null;
  sellingPrice: number | null;
  createdAt: string;
}

export interface PriceCheckBatchRow {
  id: string;
  batchCode: string;
  quantity: number;
  costPrice: string;
  sellingPrice: string;
}

export interface PriceCheckPrices {
  costPrice: string;
  sellingPrice: string;
  /** False when every batch is sold out and the prices are the last batch's. */
  isInStock: boolean;
  /** The batches behind a price range; empty when they all agree. */
  differingBatches: PriceCheckBatchRow[];
}

export interface PriceCheckProduct {
  name: string;
  barcode: string;
  thumbnailUrl: string | null;
}

export type PriceCheckResult =
  | { status: "not-found" }
  | {
      status: "found";
      product: PriceCheckProduct;
      /** Null when the product never had a batch in the selected warehouse. */
      prices: PriceCheckPrices | null;
    };

export interface PriceCheckViewProps {
  barcode: string | null;
  form: UseFormReturn<PriceCheckFormData>;
  result: PriceCheckResult | null;
  isLoading: boolean;
  errorMessage: string | null;
  onScan: (detectedCodes: BarcodeScannerDetectedCode[]) => void;
  onSubmitBarcode: () => void;
  onRetry: () => void;
  onReadAnother: () => void;
}
