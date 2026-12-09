// Advance widths of the PDF standard fonts the labels use, in 1/100 em,
// for every character they can print (WinAnsi: ASCII, the 27 Windows-1252
// extras and Latin-1). Same numbers jsPDF positions text with (checked by
// page-drawing.test.ts), and the preview measures without loading jsPDF.
// jsPDF rounds the fonts' real widths to 0.01 em, so a printed line may run
// up to 0.005 em per character past its measure (~0.3 mm on a long 6.5 pt
// line): the labels' 1.5 mm margins absorb it.

/** Characters the standard fonts can print, in table order. */
export const WIN_ANSI_CHARACTERS: string = [
  " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~",
  "\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178",
  Array.from({ length: 96 }, (_, i) => String.fromCharCode(160 + i)).join(""),
].join("")

/** Helvetica, 1/100 em, in `WIN_ANSI_CHARACTERS` order. */
export const HELVETICA_WIDTHS: readonly number[] = [
  28, 28, 35, 55, 55, 89, 66, 19, 33, 33, 39, 58, 28, 33, 28, 28, 55, 55, 55,
  55, 55, 55, 55, 55, 55, 55, 28, 28, 58, 58, 58, 55, 101, 66, 66, 72, 72, 66,
  61, 78, 72, 28, 50, 66, 55, 83, 72, 78, 66, 78, 72, 66, 61, 72, 66, 94, 66,
  66, 61, 28, 28, 28, 47, 55, 33, 55, 55, 50, 55, 55, 28, 55, 55, 22, 22, 50,
  22, 83, 55, 55, 55, 55, 33, 50, 28, 55, 50, 72, 50, 50, 50, 33, 26, 33, 58,
  53, 22, 55, 33, 100, 55, 55, 33, 100, 53, 33, 53, 53, 22, 22, 33, 33, 35, 55,
  100, 33, 100, 53, 33, 53, 53, 66, 53, 33, 55, 55, 55, 55, 53, 55, 33, 73, 37,
  55, 58, 53, 73, 33, 40, 58, 53, 53, 33, 55, 53, 28, 33, 53, 36, 55, 53, 53,
  53, 61, 66, 66, 66, 66, 66, 66, 100, 72, 66, 66, 66, 66, 28, 28, 28, 28, 53,
  72, 78, 78, 78, 78, 78, 53, 78, 72, 72, 72, 72, 53, 53, 61, 55, 55, 55, 55,
  55, 55, 89, 50, 55, 55, 55, 55, 28, 28, 28, 28, 53, 55, 55, 55, 55, 55, 55,
  58, 61, 55, 55, 55, 55, 53, 53, 50,
]

/** Helvetica-Bold, 1/100 em, in `WIN_ANSI_CHARACTERS` order. */
export const HELVETICA_BOLD_WIDTHS: readonly number[] = [
  28, 33, 47, 55, 55, 89, 72, 24, 33, 33, 39, 58, 28, 33, 28, 28, 55, 55, 55,
  55, 55, 55, 55, 55, 55, 55, 33, 33, 58, 58, 58, 61, 97, 72, 72, 72, 72, 66,
  61, 78, 72, 28, 55, 72, 61, 83, 72, 78, 66, 78, 72, 66, 61, 72, 66, 94, 66,
  66, 61, 33, 28, 33, 58, 55, 33, 55, 61, 55, 61, 55, 33, 61, 61, 28, 28, 55,
  28, 89, 61, 61, 61, 61, 39, 55, 33, 61, 55, 78, 55, 55, 50, 39, 28, 39, 58,
  56, 28, 55, 50, 100, 55, 55, 33, 100, 56, 33, 56, 56, 28, 28, 50, 50, 35, 55,
  100, 33, 100, 56, 33, 56, 56, 66, 56, 33, 55, 55, 55, 55, 56, 55, 33, 73, 37,
  55, 58, 56, 73, 33, 40, 58, 56, 56, 33, 61, 55, 28, 33, 56, 36, 55, 56, 56,
  56, 61, 72, 72, 72, 72, 72, 72, 100, 72, 66, 66, 66, 66, 28, 28, 28, 28, 56,
  72, 78, 78, 78, 78, 78, 56, 78, 72, 72, 72, 72, 56, 56, 61, 55, 55, 55, 55,
  55, 55, 89, 55, 55, 55, 55, 55, 28, 28, 28, 28, 56, 61, 61, 61, 61, 61, 61,
  58, 61, 61, 61, 61, 61, 56, 56, 55,
]

/** Courier-Bold is monospaced: every character is 0.6 em. */
export const COURIER_WIDTH = 60
