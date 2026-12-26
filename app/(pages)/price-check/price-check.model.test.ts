import { createElement, type ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildPriceCheckPrices,
  fetchPriceCheck,
  formatPriceRange,
  hasDifferingPrices,
  sortBatchesByNewest,
  usePriceCheckModel,
} from "./price-check.model";
import type { PriceCheckBatch } from "./price-check.types";

class FakeNotFoundError extends Error {}

/** Answers GETs from a table of path → body; an Error in it is thrown. */
class FakeStockApi {
  responses = new Map<string, unknown>();
  requestedPaths: string[] = [];

  get(path: string) {
    this.requestedPaths.push(path);
    return { json: async () => this.answer(path) };
  }

  private answer(path: string): unknown {
    const response = this.responses.get(path) ?? new FakeNotFoundError(path);
    if (response instanceof Error) throw response;
    return { success: true, data: response };
  }
}

let fakeApi = new FakeStockApi();
let selectedWarehouseId = "wh-1";

vi.mock("@/lib/api", () => ({
  api: { get: (path: string) => fakeApi.get(path) },
  isApiNotFoundError: (error: unknown) => error instanceof FakeNotFoundError,
}));

vi.mock("@/hooks/use-selected-warehouse", () => ({
  useSelectedWarehouse: () => ({ warehouseId: selectedWarehouseId }),
}));

const makeBatch = (
  overrides: Partial<PriceCheckBatch> = {},
): PriceCheckBatch => ({
  id: "b-1",
  batchCode: "L001",
  quantity: 3,
  costPrice: 1590,
  sellingPrice: 2990,
  createdAt: "2026-05-01T10:00:00",
  ...overrides,
});

const PRODUCT = { id: "p-1", name: "Refil Essencial", barcode: "789" };
const PRODUCT_PATH = "products/barcode/789";
const batchesPath = (warehouseId: string) =>
  `batches/warehouses/${warehouseId}/products/p-1/batches`;

// Intl separates "R$" from the number with a non-breaking space.
const plain = (text: string | undefined) => text?.replaceAll("\u00a0", " ");

beforeEach(() => {
  fakeApi = new FakeStockApi();
  selectedWarehouseId = "wh-1";
});

afterEach(() => cleanup());

describe("formatPriceRange", () => {
  it("shows one price when all are equal", () => {
    expect(plain(formatPriceRange([1590, 1590]))).toBe("R$ 15,90");
  });

  it("shows the lowest and the highest when they differ", () => {
    expect(plain(formatPriceRange([2000, 1000, 1500]))).toBe(
      "R$ 10,00 a R$ 20,00",
    );
  });

  it("ignores missing prices and says so when none is known", () => {
    expect(plain(formatPriceRange([null, 1000]))).toBe("R$ 10,00");
    expect(formatPriceRange([null])).toBe("Não informado");
    expect(formatPriceRange([])).toBe("Não informado");
  });
});

describe("sortBatchesByNewest", () => {
  it("puts the newest first without changing the input", () => {
    const older = makeBatch({ id: "old", createdAt: "2026-01-01T00:00:00" });
    const newer = makeBatch({ id: "new", createdAt: "2026-02-01T00:00:00" });
    const batches = [older, newer];

    expect(sortBatchesByNewest(batches)).toEqual([newer, older]);
    expect(batches).toEqual([older, newer]);
  });
});

describe("hasDifferingPrices", () => {
  it("compares both cost and selling price", () => {
    expect(hasDifferingPrices([makeBatch(), makeBatch()])).toBe(false);
    expect(hasDifferingPrices([makeBatch(), makeBatch({ costPrice: 1 })])).toBe(true);
    expect(hasDifferingPrices([makeBatch(), makeBatch({ sellingPrice: null })])).toBe(true);
  });
});

describe("buildPriceCheckPrices", () => {
  it("returns null without batches", () => {
    expect(buildPriceCheckPrices([])).toBeNull();
  });

  it("uses only batches with stock", () => {
    const prices = buildPriceCheckPrices([
      makeBatch(),
      makeBatch({ id: "sold", quantity: 0, costPrice: 1, sellingPrice: 2 }),
    ]);

    expect(plain(prices?.costPrice)).toBe("R$ 15,90");
    expect(plain(prices?.sellingPrice)).toBe("R$ 29,90");
    expect(prices?.isInStock).toBe(true);
    expect(prices?.differingBatches).toEqual([]);
  });

  it("lists the batches, newest first, when prices differ", () => {
    const prices = buildPriceCheckPrices([
      makeBatch({ id: "old" }),
      makeBatch({
        id: "new",
        batchCode: null,
        costPrice: 1800,
        createdAt: "2026-06-01T10:00:00",
      }),
    ]);

    expect(plain(prices?.costPrice)).toBe("R$ 15,90 a R$ 18,00");
    expect(plain(prices?.sellingPrice)).toBe("R$ 29,90");
    expect(prices?.differingBatches.map((b) => b.id)).toEqual(["new", "old"]);
    expect(prices?.differingBatches[0].batchCode).toBe("Sem código");
  });

  it("falls back to the newest batch when everything is sold out", () => {
    const prices = buildPriceCheckPrices([
      makeBatch({ quantity: 0, costPrice: 100 }),
      makeBatch({ quantity: 0, costPrice: 200, createdAt: "2026-07-01T10:00:00" }),
    ]);

    expect(plain(prices?.costPrice)).toBe("R$ 2,00");
    expect(prices?.isInStock).toBe(false);
  });
});

describe("fetchPriceCheck", () => {
  it("finds the product and its prices in the given warehouse", async () => {
    fakeApi.responses.set(PRODUCT_PATH, PRODUCT);
    fakeApi.responses.set(batchesPath("wh-1"), [makeBatch()]);

    const result = await fetchPriceCheck("wh-1", "789");

    expect(result).toMatchObject({
      status: "found",
      product: { name: "Refil Essencial", barcode: "789", thumbnailUrl: null },
      prices: { isInStock: true },
    });
    expect(fakeApi.requestedPaths).toEqual([PRODUCT_PATH, batchesPath("wh-1")]);
  });

  it("asks for no batches when the barcode is unknown", async () => {
    expect(await fetchPriceCheck("wh-1", "789")).toEqual({ status: "not-found" });
    expect(fakeApi.requestedPaths).toEqual([PRODUCT_PATH]);
  });

  it("rejects naming the barcode when the lookup fails", async () => {
    fakeApi.responses.set(PRODUCT_PATH, new Error("timeout"));

    await expect(fetchPriceCheck("wh-1", "789")).rejects.toThrow(/código 789/);
  });

  it("rejects naming the product when the prices fail", async () => {
    fakeApi.responses.set(PRODUCT_PATH, PRODUCT);
    fakeApi.responses.set(batchesPath("wh-1"), new Error("timeout"));

    await expect(fetchPriceCheck("wh-1", "789")).rejects.toThrow(
      /preços de Refil Essencial/,
    );
  });
});

describe("usePriceCheckModel", () => {
  const renderModel = () =>
    renderHook(() => usePriceCheckModel(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(
          SWRConfig,
          { value: { provider: () => new Map(), dedupingInterval: 0 } },
          children,
        ),
    });
  const scan = (rawValue: string) => [{ rawValue, format: "ean_13" }];

  beforeEach(() => {
    fakeApi.responses.set(PRODUCT_PATH, PRODUCT);
    fakeApi.responses.set(batchesPath("wh-1"), [makeBatch()]);
  });

  it("starts at the reader without asking the server", () => {
    const { result } = renderModel();

    expect(result.current.barcode).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(fakeApi.requestedPaths).toEqual([]);
  });

  it("shows the prices of a scanned barcode, then goes back to the reader", async () => {
    const { result } = renderModel();

    act(() => result.current.onScan(scan("789")));
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.result?.status).toBe("found"));

    act(() => result.current.onReadAnother());
    expect(result.current.barcode).toBeNull();
    expect(result.current.result).toBeNull();
  });

  it("ignores a scan without a value", () => {
    const { result } = renderModel();

    act(() => result.current.onScan([]));
    act(() => result.current.onScan(scan("  ")));

    expect(result.current.barcode).toBeNull();
  });

  it("looks up a typed barcode without surrounding spaces", async () => {
    const { result } = renderModel();

    act(() => result.current.form.setValue("barcode", " 789 "));
    await act(async () => result.current.onSubmitBarcode());

    expect(result.current.barcode).toBe("789");
    await waitFor(() => expect(result.current.result?.status).toBe("found"));
  });

  it("does not look up an empty barcode", async () => {
    const { result } = renderModel();

    await act(async () => result.current.onSubmitBarcode());

    expect(result.current.barcode).toBeNull();
    expect(fakeApi.requestedPaths).toEqual([]);
  });

  it("shows a failure and recovers on retry", async () => {
    fakeApi.responses.set(PRODUCT_PATH, new Error("timeout"));
    const { result } = renderModel();

    act(() => result.current.onScan(scan("789")));
    await waitFor(() =>
      expect(result.current.errorMessage).toContain("código 789"),
    );

    fakeApi.responses.set(PRODUCT_PATH, PRODUCT);
    act(() => result.current.onRetry());
    await waitFor(() => expect(result.current.result?.status).toBe("found"));
    expect(result.current.errorMessage).toBeNull();
  });

  it("reads the prices again when the warehouse changes", async () => {
    fakeApi.responses.set(batchesPath("wh-2"), [makeBatch({ costPrice: 500 })]);
    const { result, rerender } = renderModel();
    act(() => result.current.onScan(scan("789")));
    await waitFor(() => expect(result.current.result).not.toBeNull());

    selectedWarehouseId = "wh-2";
    rerender();

    await waitFor(() => {
      const outcome = result.current.result;
      const costPrice =
        outcome?.status === "found" ? outcome.prices?.costPrice : undefined;
      expect(plain(costPrice)).toBe("R$ 5,00");
    });
  });
});
