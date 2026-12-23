import { printableText, textWidthMm, type PageFont } from "@/lib/page-drawing"

// The words on a label, fitted to its width. Measured with the PDF fonts'
// own metrics, so what fits here fits the printed label.

export type TextStyle = { font: PageFont; sizePt: number }

const ELLIPSIS = "…"

/**
 * `text` cut to `widthMm`, ending in "…" when something was cut.
 *
 * @example truncateToWidth("Kaiak Aventura Masculino", 10, { font: "text", sizePt: 5 }) // "Kaiak Aventura M…"
 */
export function truncateToWidth(
  text: string,
  widthMm: number,
  style: TextStyle
): string {
  if (fits(text, widthMm, style)) return text
  let kept = Array.from(text)
  while (kept.length > 0 && !fits(withEllipsis(kept), widthMm, style)) {
    kept = kept.slice(0, -1)
  }
  return kept.length === 0 ? "" : withEllipsis(kept)
}

/** "Kaiak ·" + "…" reads badly: separators before the ellipsis go. */
function withEllipsis(characters: string[]): string {
  return `${characters.join("").replace(/[\s·,;:-]+$/u, "")}${ELLIPSIS}`
}

function fits(text: string, widthMm: number, style: TextStyle): boolean {
  return textWidthMm(text, style.font, style.sizePt) <= widthMm
}

/**
 * `text` wrapped at spaces onto at most `maxLines` lines of `widthMm`; a
 * word longer than a line is cut, and the last line ends in "…" when text
 * was left over.
 *
 * @example wrapToLines("Malbec Gold Desodorante Colônia 100 ml", 12, { font: "text", sizePt: 5 }, 2)
 */
export function wrapToLines(
  text: string,
  widthMm: number,
  style: TextStyle,
  maxLines: number
): string[] {
  const lines: string[] = []
  let rest = text.trim()
  while (rest !== "" && lines.length < maxLines - 1) {
    const line = firstLine(rest, widthMm, style)
    lines.push(line)
    rest = rest.slice(line.length).trimStart()
  }
  if (rest !== "" && maxLines > 0)
    lines.push(truncateToWidth(rest, widthMm, style))
  return lines.filter((line) => line !== "")
}

/** The longest start of `text` that fits, broken at a space when possible. */
function firstLine(text: string, widthMm: number, style: TextStyle): string {
  if (fits(text, widthMm, style)) return text
  let end = 0
  for (
    let space = text.indexOf(" ");
    space !== -1;
    space = text.indexOf(" ", space + 1)
  ) {
    if (!fits(text.slice(0, space), widthMm, style)) break
    end = space
  }
  if (end > 0) return text.slice(0, end)
  const characters = Array.from(text)
  let count = 1
  while (
    count < characters.length &&
    fits(characters.slice(0, count + 1).join(""), widthMm, style)
  ) {
    count += 1
  }
  return characters.slice(0, count).join("")
}

/**
 * Product and variant as one printable line of words.
 *
 * @example productText("Kaiak", "Aventura 100 ml") // "Kaiak Aventura 100 ml"
 */
export function productText(
  productName: string,
  variantLabel?: string | null
): string {
  return printableText([productName, variantLabel ?? ""].join(" "))
}

const EXPIRY_SHAPE = /^\d{2}(\d{2})-(\d{2})-\d{2}$/

/** @example isExpiryDate("2027-03-31") // true */
export function isExpiryDate(expiresOn: string): boolean {
  return EXPIRY_SHAPE.test(expiresOn)
}

/**
 * Expiry as printed on cosmetics: month and two-digit year.
 *
 * @example expiryText("2027-03-31") // "Val. 03/27"
 */
export function expiryText(expiresOn: string): string {
  return `Val. ${shortExpiryText(expiresOn)}`
}

/**
 * The bare month and year, for a half label where "Val. 03/27" doesn't fit.
 *
 * @example shortExpiryText("2027-03-31") // "03/27"
 */
export function shortExpiryText(expiresOn: string): string {
  const match = EXPIRY_SHAPE.exec(expiresOn)
  if (!match) {
    throw new Error(
      `expiry ${JSON.stringify(expiresOn)} is not a YYYY-MM-DD date`
    )
  }
  return `${match[2]}/${match[1]}`
}

type LabelDetails = { expiresOn?: string | null; lotCode?: string | null }

/**
 * The small last line: expiry first (it matters more), then the lot.
 *
 * @example detailText({ expiresOn: "2027-03-31", lotCode: "L2201" }) // "Val. 03/27 · Lote L2201"
 */
export function detailText(label: LabelDetails): string {
  const parts = [
    label.expiresOn ? expiryText(label.expiresOn) : "",
    label.lotCode ? `Lote ${printableText(label.lotCode)}` : "",
  ]
  return parts.filter((part) => part !== "").join(" · ")
}

/**
 * The detail line that fits: expiry and lot, else the expiry alone (never
 * a lot cut in half next to it), else whatever fits of it.
 *
 * @example fitDetail({ expiresOn: "2027-03-31", lotCode: "L2201A" }, 9, { font: "text-bold", sizePt: 5 }) // "Val. 03/27"
 */
export function fitDetail(
  label: LabelDetails,
  widthMm: number,
  style: TextStyle
): string {
  const full = detailText(label)
  if (fits(full, widthMm, style)) return full
  const expiry = label.expiresOn ? expiryText(label.expiresOn) : full
  return truncateToWidth(expiry, widthMm, style)
}
