import type { PrintableLabel } from "./label-design"
import { hasHalves, type LabelPair } from "./label-halves"
import { withCopies, type SheetRequest } from "./sheet-plan"

// The physical labels of a roll run, in the order the units come: one unit
// per label, or two units per label when the company prints halves.

/**
 * Whether `request` prints two units per label: the company's choice, on a
 * layout that has halves (sheets and other rolls never do).
 *
 * @example printsHalves({ ...request, layout: LABEL_LAYOUTS["niimbot-d110-12x40"], twoPerLabel: true }) // true
 */
export function printsHalves(request: SheetRequest): boolean {
  return request.twoPerLabel === true && hasHalves(request.layout)
}

/** Same product, variation, lot and expiry, from the same document line. */
function sameLine(a: PrintableLabel, b: PrintableLabel): boolean {
  return (
    a.pairGroup === b.pairGroup &&
    a.productName === b.productName &&
    (a.variantLabel ?? null) === (b.variantLabel ?? null) &&
    (a.lotCode ?? null) === (b.lotCode ?? null) &&
    (a.expiresOn ?? null) === (b.expiresOn ?? null)
  )
}

/**
 * Consecutive units two by two, only when they are the same product, lot
 * and expiry of one line: two halves cut apart are stuck on the same kind
 * of bottle. A unit left over (an odd count in its line) prints on the left
 * with a blank right half; nothing is printed twice to fill it.
 *
 * @example pairUnits([a1, a2, a3, b1]) // [{ left: a1, right: a2 }, { left: a3, right: null }, { left: b1, right: null }]
 */
export function pairUnits(labels: readonly PrintableLabel[]): LabelPair[] {
  const pairs: LabelPair[] = []
  for (let index = 0; index < labels.length; index += 1) {
    const left = labels[index]
    if (!left) continue
    const next = labels[index + 1]
    const right = next && sameLine(left, next) ? next : null
    if (right) index += 1
    pairs.push({ left, right })
  }
  return pairs
}

/**
 * Every label of the run, copies first (A, A, B, B), then paired when the
 * run prints halves; one unit per label (`right: null`) otherwise.
 *
 * @example rollLabels({ labels: [a, b], copies: 2, twoPerLabel: true, … }) // [{ left: a, right: a }, { left: b, right: b }]
 */
export function rollLabels(request: SheetRequest): LabelPair[] {
  const units = withCopies(request.labels, request.copies)
  if (printsHalves(request)) return pairUnits(units)
  return units.map((left) => ({ left, right: null }))
}

/** @example pairUnitsOf({ left: a, right: b }) // [a, b] */
export function pairUnitsOf(pair: LabelPair): PrintableLabel[] {
  return pair.right ? [pair.left, pair.right] : [pair.left]
}

/**
 * Units on the first `count` labels of a run.
 *
 * @example unitsOnLabels(pairs, 3) // 6 when the first three are full pairs
 */
export function unitsOnLabels(
  pairs: readonly LabelPair[],
  count: number
): number {
  return pairs
    .slice(0, count)
    .reduce((sum, pair) => sum + pairUnitsOf(pair).length, 0)
}
