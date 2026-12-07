// The desktop "moment" of the auth screens: a shelf label from a stockroom,
// the object this product is about. Decorative (aria-hidden); the caption
// says the one thing it shows: stock lives in batches, each with its expiry.

// Bar/space widths of a made-up code, alternating bar, space, bar…
const BARCODE_WIDTHS = "21121311213112212113121122131121312112113121"

type Bar = { x: number; width: number }

/** Bars at their x offsets, plus the total width (for the viewBox). */
function layoutBarcode(widths: string): { bars: Bar[]; total: number } {
  const bars: Bar[] = []
  let x = 0
  widths.split("").forEach((digit, index) => {
    if (index % 2 === 0) bars.push({ x, width: Number(digit) })
    x += Number(digit)
  })
  return { bars, total: x }
}

const BARCODE = layoutBarcode(BARCODE_WIDTHS)

function Barcode() {
  return (
    <svg
      viewBox={`0 0 ${BARCODE.total} 24`}
      className="h-12 w-full"
      preserveAspectRatio="none"
    >
      {BARCODE.bars.map((bar) => (
        <rect
          key={bar.x}
          x={bar.x}
          y="0"
          width={bar.width}
          height="24"
          fill="currentColor"
        />
      ))}
    </svg>
  )
}

function LabelRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-mono text-sm tabular-nums">{value}</span>
    </div>
  )
}

export function StockLabelArt() {
  return (
    <figure className="flex w-full max-w-sm flex-col items-center gap-8">
      <div
        aria-hidden
        className="flex w-full -rotate-2 flex-col gap-6 rounded-xl border bg-card p-6 text-card-foreground shadow-sm motion-safe:animate-in motion-safe:delay-100 motion-safe:duration-700 motion-safe:ease-fluid motion-safe:fill-mode-both motion-safe:fade-in"
      >
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-lg font-medium">Sabonete de aveia 90 g</span>
          <span className="font-mono text-sm text-muted-foreground">
            SAB-AVE-090
          </span>
        </div>
        <div className="grid grid-cols-3 gap-4">
          <LabelRow label="Lote" value="L2411-07" />
          <LabelRow label="Validade" value="11/2027" />
          <LabelRow label="Saldo" value="148 un." />
        </div>
        <Barcode />
        <span className="text-sm text-muted-foreground">
          Depósito Centro · prateleira B3
        </span>
      </div>
      <figcaption className="max-w-xs text-center text-base text-muted-foreground">
        Cada lote com sua validade, em cada depósito.
      </figcaption>
    </figure>
  )
}
