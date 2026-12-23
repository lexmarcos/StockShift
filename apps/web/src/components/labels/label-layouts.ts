// Label sheet presets and where each label lands, in millimetres from the
// page's top-left corner. A printer format (a thermal roll, another sheet)
// is one more entry in LABEL_LAYOUTS: page, grid and the label's design.

export type LabelLayoutId =
  | "pimaco-a4249"
  | "pimaco-a4251"
  | "plain-a4-cut"
  | "thermal-40x25"
  | "niimbot-d110-12x40"

/** How one label is drawn: the QR's module size and the text around it. */
export type LabelDesign = {
  /** Side of one QR module. */
  moduleMm: number
  /** White modules around the symbol, inside the label, with no ink. */
  quietModules: number
  /** Text and the symbol stay this far inside the label (feed drift, scissors). */
  marginMm: number
  /** The unit code: one line ("7K3 QX9M") or two ("7K3" over "QX9M"). */
  code: { sizePt: number; lines: 1 | 2 }
  /** Product + variant, wrapped onto at most this many lines. */
  productLines: number
  /** Product and "Val. 03/27" size. */
  detailSizePt: number
  /**
   * Where the symbol starts, when further in than the margin and quiet zone
   * ask: a roll's labels drift along the feed, and the quiet zone must stay
   * on the label (a dark bottle behind it reads as ink).
   */
  qrLeftMm?: number
}

/**
 * A thermal roll printer that takes one bitmap per label: the label is drawn
 * in whole printer dots, `widthMm` along the feed and `heightMm` across the
 * head.
 */
export type RollPrinter = {
  /** Dots per inch when the printer doesn't say (images for its own app). */
  dpi: number
  /** niimbluelib's "left": the bitmap is landscape, its left edge feeds out first. */
  printDirection: "left" | "top"
}

/**
 * Two units on one label of a roll, cut apart with scissors: each half is
 * [QR | text] on the left and [text | QR] on the right (mirrored, so the
 * QR sits on the outside and the cut never lands near a quiet zone). The
 * QR is the layout's own (module, quiet zone, `qrLeftMm` from each outer
 * edge); each half's text is the code on two lines and the bare expiry.
 */
export type HalvesDesign = {
  /** Text keeps this far from the cut in the middle (a scissors' slip). */
  cutClearanceMm: number
  /** The code, "7K3" over "QX9M". */
  codeSizePt: number
  /** "03/27", bold. */
  expirySizePt: number
  /** The dashed line she cuts along: width, dash and gap. */
  cutGuide: { widthMm: number; dashMm: number; gapMm: number }
}

export type LabelGrid = {
  columns: number
  rows: number
  /** Top-left corner of the first label. */
  leftMm: number
  topMm: number
  /** Distance between the same corner of neighbouring labels. */
  pitchXMm: number
  pitchYMm: number
}

export type LabelLayout = {
  id: LabelLayoutId
  /** pt-BR, shown in the picker. */
  name: string
  page: { widthMm: number; heightMm: number }
  label: { widthMm: number; heightMm: number }
  grid: LabelGrid
  /** Plain paper: thin grey lines to cut along. Never on adhesive sheets. */
  cutLines: boolean
  /** Shown in the picker; a preset for a printer she doesn't have yet isn't. */
  offered: boolean
  design: LabelDesign
  /** Set for printers the app talks to (Bluetooth) or sends images for. */
  roll?: RollPrinter
  /** Set for rolls that can print two units per label ("2 por etiqueta"). */
  halves?: HalvesDesign
}

const A4 = { widthMm: 210, heightMm: 297 }

// Pimaco's own Word parameters for these sheets ("Parâmetros de impressão
// Inkjet/Laser A4", editor.pimaco.com.br/documents/parametros/inkjet_a4/
// params_inkjet_a4_especiais_word_2007.doc, in cm): margins, "densidade"
// (pitch), label size, columns and rows. label-layouts.test.ts checks that
// each grid fills A4 with equal margins on both sides.
const PIMACO_A4249: LabelLayout = {
  id: "pimaco-a4249",
  name: "Pimaco A4249 · 126 por folha (26 × 15 mm)",
  page: A4,
  label: { widthMm: 26, heightMm: 15 },
  grid: {
    columns: 7,
    rows: 18,
    leftMm: 8,
    topMm: 13.5,
    pitchXMm: 28,
    pitchYMm: 15,
  },
  cutLines: false,
  offered: true,
  design: {
    moduleMm: 0.5,
    quietModules: 4,
    marginMm: 1.5,
    code: { sizePt: 8.5, lines: 2 },
    productLines: 2,
    detailSizePt: 5,
  },
}

/** Same grid as Avery L7651 / other 65-up 38.1 × 21.2 mm sheets, within 0.2 mm. */
const PIMACO_A4251: LabelLayout = {
  id: "pimaco-a4251",
  name: "Pimaco A4251 · 65 por folha (38,2 × 21,2 mm)",
  page: A4,
  label: { widthMm: 38.2, heightMm: 21.2 },
  grid: {
    columns: 5,
    rows: 13,
    leftMm: 4.5,
    topMm: 10.7,
    pitchXMm: 40.7,
    pitchYMm: 21.2,
  },
  cutLines: false,
  offered: true,
  design: {
    moduleMm: 0.6,
    quietModules: 4,
    marginMm: 1.5,
    code: { sizePt: 10, lines: 1 },
    productLines: 3,
    detailSizePt: 6.5,
  },
}

// Any printer, any paper: cut along the grey lines and tape the label on.
// 15 mm page margins keep the grid inside every printer's printable area.
const PLAIN_A4_CUT: LabelLayout = {
  id: "plain-a4-cut",
  name: "Folha A4 comum · cortar com tesoura (30 × 18 mm)",
  page: A4,
  label: { widthMm: 30, heightMm: 18 },
  grid: {
    columns: 6,
    rows: 15,
    leftMm: 15,
    topMm: 13.5,
    pitchXMm: 30,
    pitchYMm: 18,
  },
  cutLines: true,
  offered: true,
  design: {
    moduleMm: 0.5,
    // A cut 1 mm off still leaves 3 white modules beside the symbol.
    quietModules: 4,
    marginMm: 2.5,
    code: { sizePt: 9, lines: 2 },
    productLines: 2,
    detailSizePt: 5.5,
  },
}

// Thermal label printers (203 dpi = 8 dots/mm) print one label per page on a
// roll. Module 0.625 mm = 5 whole dots: a fractional module prints as
// uneven bars. Not offered until she has such a printer.
const THERMAL_40X25: LabelLayout = {
  id: "thermal-40x25",
  name: "Impressora térmica · rolo 40 × 25 mm",
  page: { widthMm: 40, heightMm: 25 },
  label: { widthMm: 40, heightMm: 25 },
  grid: {
    columns: 1,
    rows: 1,
    leftMm: 0,
    topMm: 0,
    pitchXMm: 40,
    pitchYMm: 25,
  },
  cutLines: false,
  offered: false,
  design: {
    moduleMm: 0.625,
    quietModules: 4,
    marginMm: 1.5,
    code: { sizePt: 11, lines: 1 },
    productLines: 3,
    detailSizePt: 6.5,
  },
}

// NIIMBOT D110_M (niimbluelib 0.50.1: model id 2320, 203 dpi, print
// direction "left") with its 12 × 40 mm roll: 96 × 320 dots. The 12 mm side
// decides the QR: 21 modules plus 4 quiet modules on each side is 29, and
// 29 × 3 = 87 dots fits 96 (4 dots per module would need 116), so modules
// are 3 dots (0.375 mm). The text column then has 10 mm of height: the code
// (11 pt, the one thing typed when a camera fails), one product line and the
// bold expiry (7 pt, 14-dot capitals, legible at 203 dpi). The product goes
// first when short of room: the bottle says what it is, not its expiry.
const NIIMBOT_D110_12X40: LabelLayout = {
  id: "niimbot-d110-12x40",
  name: "Etiquetadora Niimbot D110 · rolo 12 × 40 mm",
  page: { widthMm: 40, heightMm: 12 },
  label: { widthMm: 40, heightMm: 12 },
  grid: {
    columns: 1,
    rows: 1,
    leftMm: 0,
    topMm: 0,
    pitchXMm: 40,
    pitchYMm: 12,
  },
  cutLines: false,
  offered: true,
  design: {
    moduleMm: 0.375,
    quietModules: 4,
    marginMm: 1,
    qrLeftMm: 2,
    code: { sizePt: 11, lines: 1 },
    productLines: 1,
    detailSizePt: 7,
  },
  roll: { dpi: 203, printDirection: "left" },
  // Two halves of 20 × 12 mm (160 × 96 dots): the QR exactly as above, 2 mm
  // from each outer edge (quiet zones 0.5–11.375 and 28.625–39.5 mm, ≥ 8.6
  // mm from the cut); the text column between quiet zone and cut is 7.625
  // mm wide (61 dots) once 1 mm is kept from the cut, where Courier-Bold
  // 9 pt "QX9M" (7.62 mm) is the largest code that fits and "03/27" in bold
  // 7 pt still does ("Val. 03/27" doesn't). No product, no lot: the bottle
  // says what it is. The guide is 2 dots wide, 4 dots on and 4 off.
  halves: {
    cutClearanceMm: 1,
    codeSizePt: 9,
    expirySizePt: 7,
    cutGuide: { widthMm: 0.25, dashMm: 0.5, gapMm: 0.5 },
  },
}

export const LABEL_LAYOUTS: Record<LabelLayoutId, LabelLayout> = {
  "pimaco-a4249": PIMACO_A4249,
  "pimaco-a4251": PIMACO_A4251,
  "plain-a4-cut": PLAIN_A4_CUT,
  "thermal-40x25": THERMAL_40X25,
  "niimbot-d110-12x40": NIIMBOT_D110_12X40,
}

/** Small enough for a perfume cap; the sheet a stationery shop has. */
export const DEFAULT_LABEL_LAYOUT_ID: LabelLayoutId = "pimaco-a4249"

/** The presets the picker shows, in its order. */
export function offeredLayouts(): LabelLayout[] {
  return Object.values(LABEL_LAYOUTS).filter((layout) => layout.offered)
}

export function isLabelLayoutId(value: string): value is LabelLayoutId {
  return Object.hasOwn(LABEL_LAYOUTS, value)
}

/** @example labelsPerPage(LABEL_LAYOUTS["pimaco-a4249"]) // 126 */
export function labelsPerPage(layout: LabelLayout): number {
  return layout.grid.columns * layout.grid.rows
}

/** Where one label goes: page (from 0), position on it, top-left corner. */
export type LabelSlot = {
  page: number
  position: number
  xMm: number
  yMm: number
}

/**
 * The slot of each of `count` labels, in reading order (left to right, top
 * to bottom), after skipping the first `skip` positions of the first page
 * (labels already peeled off a partly used sheet).
 *
 * @example labelSlots(LABEL_LAYOUTS["pimaco-a4251"], 2, 64) // last of page 0, first of page 1
 */
export function labelSlots(
  layout: LabelLayout,
  count: number,
  skip: number
): LabelSlot[] {
  assertSkip(layout, skip)
  const perPage = labelsPerPage(layout)
  const { columns, leftMm, topMm, pitchXMm, pitchYMm } = layout.grid
  return Array.from({ length: count }, (_, index) => {
    const overall = skip + index
    const position = overall % perPage
    return {
      page: Math.floor(overall / perPage),
      position,
      // Multiplied, never accumulated: no rounding drift down the sheet.
      xMm: leftMm + (position % columns) * pitchXMm,
      yMm: topMm + Math.floor(position / columns) * pitchYMm,
    }
  })
}

/** @example pageCount(LABEL_LAYOUTS["pimaco-a4251"], 2, 64) // 2 */
export function pageCount(
  layout: LabelLayout,
  count: number,
  skip: number
): number {
  assertSkip(layout, skip)
  if (count === 0) return 0
  return Math.ceil((skip + count) / labelsPerPage(layout))
}

/** Positions a partly used sheet can skip: 0 to one less than a full sheet. */
export function maxSkip(layout: LabelLayout): number {
  return labelsPerPage(layout) - 1
}

function assertSkip(layout: LabelLayout, skip: number): void {
  if (!Number.isInteger(skip) || skip < 0 || skip > maxSkip(layout)) {
    throw new Error(
      `skip ${skip} is out of range for ${layout.id}: expected an integer from 0 to ${maxSkip(layout)}`
    )
  }
}
