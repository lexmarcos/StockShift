/**
 * How many of a barcode's last digits are made large: the items of one box
 * share the first ones (country and maker, 7 to 9 digits), so the last
 * four are what she matches against the products on the table.
 */
export const DISTINCT_DIGITS = 4

/**
 * A barcode with its last digits large and heavy ("400638133 **3931**"
 * reads as one number to screen readers).
 *
 * @example <CodeDigits code="4006381333931" />
 */
export function CodeDigits({ code }: { code: string }) {
  const head = code.slice(0, -DISTINCT_DIGITS)
  const tail = code.slice(-DISTINCT_DIGITS)
  return (
    <span className="font-mono tabular-nums">
      {head}
      <strong className="text-lg font-semibold">{tail}</strong>
    </span>
  )
}
