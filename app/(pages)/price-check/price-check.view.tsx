import { Package, PackageSearch, ScanBarcode, Search } from "lucide-react";
import { BarcodeScanner } from "@/components/product/barcode-scanner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { FixedBottomBar } from "@/components/ui/fixed-bottom-bar";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/ui/loading-state";
import { PageContainer } from "@/components/ui/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { RemoteImage } from "@/components/ui/remote-image";
import { cn } from "@/lib/utils";
import type {
  PriceCheckBatchRow,
  PriceCheckPrices,
  PriceCheckProduct,
  PriceCheckViewProps,
} from "./price-check.types";

const BarcodeForm = ({
  form,
  onSubmitBarcode,
}: Pick<PriceCheckViewProps, "form" | "onSubmitBarcode">) => (
  <Form {...form}>
    <form onSubmit={onSubmitBarcode} noValidate>
      <FormField
        control={form.control}
        name="barcode"
        render={({ field }) => (
          <FormItem>
            <FormLabel className="text-xs text-neutral-400">
              Ou digite o código
            </FormLabel>
            <div className="flex gap-2">
              <FormControl>
                <Input
                  {...field}
                  autoComplete="off"
                  enterKeyHint="search"
                  className="h-11 rounded-[4px] border-neutral-800 bg-[#171717] md:h-11"
                />
              </FormControl>
              <Button
                type="submit"
                variant="outline"
                className="h-11 rounded-[4px] border-neutral-800 bg-transparent text-xs font-bold uppercase tracking-wide text-neutral-200 hover:bg-neutral-800 hover:text-white"
              >
                <Search className="size-4" strokeWidth={2} />
                Buscar
              </Button>
            </div>
            <FormMessage />
          </FormItem>
        )}
      />
    </form>
  </Form>
);

const BarcodeReader = ({
  form,
  onScan,
  onSubmitBarcode,
}: Pick<PriceCheckViewProps, "form" | "onScan" | "onSubmitBarcode">) => (
  <div className="space-y-6">
    <div>
      <p className="mb-3 text-sm text-neutral-400">
        Aponte a câmera para o código de barras do produto.
      </p>
      <div className="overflow-hidden rounded-[4px] border border-neutral-800 bg-black">
        <BarcodeScanner
          onScan={onScan}
          components={{ finder: true }}
          styles={{ container: { height: "min(48vh, 420px)" } }}
        />
      </div>
    </div>
    <BarcodeForm form={form} onSubmitBarcode={onSubmitBarcode} />
  </div>
);

const ProductSummary = ({ product }: { product: PriceCheckProduct }) => (
  <div className="flex items-center gap-4">
    <div className="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-neutral-800 bg-neutral-900">
      {product.thumbnailUrl ? (
        <RemoteImage
          src={product.thumbnailUrl}
          alt=""
          fill
          sizes="64px"
          className="object-cover"
        />
      ) : (
        <Package className="size-6 text-neutral-600" strokeWidth={2} />
      )}
    </div>
    <div className="min-w-0">
      <h2 className="break-words text-lg font-bold text-white">
        {product.name}
      </h2>
      <p className="break-all font-mono text-xs text-neutral-500">
        {product.barcode}
      </p>
    </div>
  </div>
);

const PriceTile = ({
  label,
  price,
  priceClassName,
}: {
  label: string;
  price: string;
  priceClassName: string;
}) => (
  <div className="rounded-[4px] border border-neutral-800 bg-[#171717] p-5">
    <dt className="text-sm text-neutral-400">{label}</dt>
    <dd className={cn("mt-1 text-3xl font-bold tabular-nums", priceClassName)}>
      {price}
    </dd>
  </div>
);

const DifferingBatches = ({ batches }: { batches: PriceCheckBatchRow[] }) => (
  <section>
    <h3 className="mb-3 text-sm font-bold text-white">
      O preço muda conforme o lote
    </h3>
    <ul className="divide-y divide-neutral-800 rounded-[4px] border border-neutral-800 bg-[#171717]">
      {batches.map((batch) => (
        <li key={batch.id} className="space-y-1 px-5 py-3">
          <div className="flex justify-between gap-4 text-xs text-neutral-500">
            <span className="break-all font-mono">{batch.batchCode}</span>
            <span className="shrink-0 tabular-nums">{batch.quantity} un.</span>
          </div>
          <div className="flex flex-wrap justify-between gap-x-4 text-sm tabular-nums">
            <span className="text-neutral-200">Compra {batch.costPrice}</span>
            <span className="text-emerald-400">Venda {batch.sellingPrice}</span>
          </div>
        </li>
      ))}
    </ul>
  </section>
);

const ProductPrices = ({ prices }: { prices: PriceCheckPrices }) => (
  <div className="space-y-6">
    {!prices.isInStock && (
      <p className="rounded-[4px] border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-400">
        Sem estoque neste armazém. Estes são os preços do último lote.
      </p>
    )}
    <dl className="grid gap-4 md:grid-cols-2">
      <PriceTile
        label="Valor da compra"
        price={prices.costPrice}
        priceClassName="text-white"
      />
      <PriceTile
        label="Valor de venda"
        price={prices.sellingPrice}
        priceClassName="text-emerald-400"
      />
    </dl>
    {prices.differingBatches.length > 0 && (
      <DifferingBatches batches={prices.differingBatches} />
    )}
  </div>
);

const PriceCheckOutcome = ({
  barcode,
  result,
  isLoading,
  errorMessage,
  onRetry,
}: Pick<
  PriceCheckViewProps,
  "barcode" | "result" | "isLoading" | "errorMessage" | "onRetry"
>) => {
  if (isLoading) return <LoadingState message="Consultando preço..." />;
  if (errorMessage) {
    return (
      <ErrorState
        title="Preço não consultado"
        description={errorMessage}
        onRetry={onRetry}
      />
    );
  }
  if (!result) return null;
  if (result.status === "not-found") {
    return (
      <EmptyState
        icon={PackageSearch}
        title="Produto não encontrado"
        description={`Nenhum produto cadastrado com o código ${barcode}.`}
      />
    );
  }

  return (
    <div className="space-y-6">
      <ProductSummary product={result.product} />
      {result.prices ? (
        <ProductPrices prices={result.prices} />
      ) : (
        <EmptyState
          icon={Package}
          title="Sem preço neste armazém"
          description="Este produto está cadastrado, mas nunca teve lote no armazém selecionado."
        />
      )}
    </div>
  );
};

export const PriceCheckView = ({
  barcode,
  form,
  onScan,
  onSubmitBarcode,
  onReadAnother,
  ...outcome
}: PriceCheckViewProps) => (
  <PageContainer bottomPadding={barcode ? "fixed-bar" : "default"}>
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Consultar preço" />
      {barcode ? (
        <div aria-live="polite">
          <PriceCheckOutcome barcode={barcode} {...outcome} />
        </div>
      ) : (
        <BarcodeReader
          form={form}
          onScan={onScan}
          onSubmitBarcode={onSubmitBarcode}
        />
      )}
    </div>
    {barcode && (
      <FixedBottomBar>
        <div className="mx-auto max-w-2xl">
          <Button
            type="button"
            onClick={onReadAnother}
            className="h-12 w-full rounded-[4px] bg-blue-600 text-sm font-bold text-white hover:bg-blue-700"
          >
            <ScanBarcode className="size-5" strokeWidth={2} />
            Ler outro código
          </Button>
        </div>
      </FixedBottomBar>
    )}
  </PageContainer>
);
