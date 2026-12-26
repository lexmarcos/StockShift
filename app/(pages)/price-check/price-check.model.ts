import { useCallback, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import useSWR from "swr";
import { lookupStockMovementProductByBarcode } from "@/app/(pages)/stock-movements/create/stock-movement-product-lookup";
import type { BarcodeScannerDetectedCode } from "@/components/product/barcode-scanner.types";
import { useSelectedWarehouse } from "@/hooks/use-selected-warehouse";
import { api } from "@/lib/api";
import { formatCents, formatCentsToBRL } from "@/lib/currency";
import { resolveThumbnailUrl } from "@/lib/thumbnails";
import { priceCheckSchema, type PriceCheckFormData } from "./price-check.schema";
import type {
  PriceCheckBatch,
  PriceCheckBatchRow,
  PriceCheckPrices,
  PriceCheckResult,
  PriceCheckViewProps,
} from "./price-check.types";

const MISSING_PRICE_LABEL = "Não informado";

interface PriceCheckBatchesResponse {
  success: boolean;
  data: PriceCheckBatch[] | null;
}

type PriceCheckKey = readonly ["price-check", string, string];

/** One price, or "R$ 10,00 a R$ 12,00" when the batches disagree. */
export const formatPriceRange = (prices: readonly (number | null)[]): string => {
  const knownPrices = prices.filter((price) => price !== null);
  if (knownPrices.length === 0) return MISSING_PRICE_LABEL;

  const lowest = Math.min(...knownPrices);
  const highest = Math.max(...knownPrices);
  if (lowest === highest) return formatCents(lowest);
  return `${formatCents(lowest)} a ${formatCents(highest)}`;
};

export const sortBatchesByNewest = (
  batches: readonly PriceCheckBatch[],
): PriceCheckBatch[] =>
  [...batches].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

export const hasDifferingPrices = (
  batches: readonly PriceCheckBatch[],
): boolean => {
  const pricePairs = batches.map((b) => `${b.costPrice}|${b.sellingPrice}`);
  return new Set(pricePairs).size > 1;
};

const toBatchRow = (batch: PriceCheckBatch): PriceCheckBatchRow => ({
  id: batch.id,
  batchCode: batch.batchCode ?? "Sem código",
  quantity: batch.quantity,
  costPrice: formatCentsToBRL(batch.costPrice, MISSING_PRICE_LABEL),
  sellingPrice: formatCentsToBRL(batch.sellingPrice, MISSING_PRICE_LABEL),
});

/**
 * Prices of what can be sold now: the batches with stock. With everything sold
 * out, the newest batch tells what was last paid and charged.
 */
export const buildPriceCheckPrices = (
  batches: readonly PriceCheckBatch[],
): PriceCheckPrices | null => {
  const newestFirst = sortBatchesByNewest(batches);
  if (newestFirst.length === 0) return null;

  const inStock = newestFirst.filter((batch) => batch.quantity > 0);
  const pricedBatches = inStock.length > 0 ? inStock : newestFirst.slice(0, 1);

  return {
    costPrice: formatPriceRange(pricedBatches.map((b) => b.costPrice)),
    sellingPrice: formatPriceRange(pricedBatches.map((b) => b.sellingPrice)),
    isInStock: inStock.length > 0,
    differingBatches: hasDifferingPrices(pricedBatches)
      ? pricedBatches.map(toBatchRow)
      : [],
  };
};

const fetchPriceCheckBatches = async (
  warehouseId: string,
  productId: string,
  productName: string,
): Promise<PriceCheckBatch[]> => {
  try {
    const response = await api
      .get(`batches/warehouses/${warehouseId}/products/${productId}/batches`)
      .json<PriceCheckBatchesResponse>();
    return response.data ?? [];
  } catch (error) {
    throw new Error(
      `Não foi possível consultar os preços de ${productName}. Verifique a conexão e tente novamente.`,
      { cause: error },
    );
  }
};

export const fetchPriceCheck = async (
  warehouseId: string,
  barcode: string,
): Promise<PriceCheckResult> => {
  const lookup = await lookupStockMovementProductByBarcode(barcode);
  if (lookup.status === "not-found") return { status: "not-found" };
  if (lookup.status === "error") throw new Error(lookup.message);

  const { product } = lookup;
  const batches = await fetchPriceCheckBatches(
    warehouseId,
    product.id,
    product.name,
  );
  return {
    status: "found",
    product: {
      name: product.name,
      barcode: product.barcode ?? barcode,
      thumbnailUrl: resolveThumbnailUrl(product, "sm"),
    },
    prices: buildPriceCheckPrices(batches),
  };
};

const usePriceCheckQuery = (barcode: string | null) => {
  const { warehouseId } = useSelectedWarehouse();
  const key: PriceCheckKey | null =
    warehouseId && barcode ? ["price-check", warehouseId, barcode] : null;

  return useSWR<PriceCheckResult, Error, PriceCheckKey | null>(
    key,
    ([, keyWarehouseId, keyBarcode]) =>
      fetchPriceCheck(keyWarehouseId, keyBarcode),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
};

export const usePriceCheckModel = (): PriceCheckViewProps => {
  const [barcode, setBarcode] = useState<string | null>(null);
  const form = useForm<PriceCheckFormData>({
    resolver: zodResolver(priceCheckSchema),
    defaultValues: { barcode: "" },
  });
  const { data, error, isValidating, mutate } = usePriceCheckQuery(barcode);
  const isLoading = isValidating && !data;

  const onScan = useCallback((detectedCodes: BarcodeScannerDetectedCode[]) => {
    const scannedBarcode = detectedCodes[0]?.rawValue.trim();
    if (scannedBarcode) setBarcode(scannedBarcode);
  }, []);

  const onReadAnother = () => {
    form.reset();
    setBarcode(null);
  };

  return {
    barcode,
    form,
    result: data ?? null,
    isLoading,
    errorMessage: isLoading ? null : (error?.message ?? null),
    onScan,
    onSubmitBarcode: form.handleSubmit((values) => setBarcode(values.barcode)),
    onRetry: () => void mutate(),
    onReadAnother,
  };
};
