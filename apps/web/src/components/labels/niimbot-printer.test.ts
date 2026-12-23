import {
  AutoShutdownTime,
  findPrintTask,
  PrinterModel,
  type PrinterInfo,
} from "@mmote/niimbluelib"
import { describe, expect, it } from "vitest"

import { LABEL_LAYOUTS } from "@/components/labels/label-layouts"
import {
  printerRefusal,
  type PrinterIdentity,
} from "@/components/labels/label-printer"
import {
  BitmapImageSource,
  chooseTask,
  encodeLabel,
  identityOf,
} from "@/components/labels/niimbot-printer"
import { blankBitmap, inkRect } from "@/components/labels/roll-raster"

const NIIMBOT = LABEL_LAYOUTS["niimbot-d110-12x40"]

describe("niimbluelib 0.50.1's own choice (what chooseTask guards)", () => {
  it("prints a D110_M on protocol 4 with D110M_V4 and on anything else with B1", () => {
    expect(findPrintTask(PrinterModel.D110_M, 4)).toBe("D110M_V4")
    expect(findPrintTask(PrinterModel.D110_M, 3)).toBe("B1")
    expect(findPrintTask(PrinterModel.D110_M, 5)).toBe("B1")
  })
})

describe("chooseTask", () => {
  it("takes the library's exact model and protocol entry (firmware 4.31 on protocol 4)", () => {
    expect(chooseTask(PrinterModel.D110_M, 4, "4.31")).toBe("D110M_V4")
  })

  it("keeps B1 for the old D110_M firmwares reported to print with it", () => {
    expect(chooseTask(PrinterModel.D110_M, 3, "4.13")).toBe("B1")
  })

  it.each([
    ["4.31", 5],
    ["4.25", 3],
    [null, 3],
    // niimbluelib's fallback version string when the printer won't say it plainly.
    ["4.31/11.03", 3],
  ])(
    "won't guess B1 for a D110_M on firmware %s, protocol %s",
    (firmware, protocol) => {
      expect(chooseTask(PrinterModel.D110_M, protocol, firmware)).toBeNull()
    }
  )

  it("refuses a model the library maps to no task (no protocol-4 guess)", () => {
    expect(chooseTask(PrinterModel.A20, 4, "1.00")).toBeNull()
    expect(chooseTask(null, 4, "1.00")).toBeNull()
  })

  it("keeps a model's plain entry", () => {
    expect(chooseTask(PrinterModel.D110, 3, "13.14")).toBe("D110")
  })
})

function fakeClient(info: Partial<PrinterInfo>, modelId: number | undefined) {
  const settings = {
    powerSound: false,
    connectionSound: false,
    autoShutdownTime: AutoShutdownTime.ShutdownTime1,
  }
  return {
    getPrinterInfo: (): PrinterInfo => ({ settings, ...info, modelId }),
    getModelMetadata: () =>
      modelId === 2320
        ? {
            model: PrinterModel.D110_M,
            id: [2320] as [number],
            dpi: 203,
            printDirection: "left" as const,
            paperTypes: [],
            densityMin: 1,
            densityMax: 5,
            densityDefault: 3,
          }
        : undefined,
  }
}

describe("identityOf", () => {
  it("reads the user's D110_M as niimbluelib reports it", () => {
    const client = fakeClient(
      {
        softwareVersion: "4.31",
        hardwareVersion: "4.01",
        protocolVersion: 4,
        printheadWidth: 96,
      },
      2320
    )

    expect(identityOf(client, "D110_M-H926023169")).toEqual({
      deviceName: "D110_M-H926023169",
      model: "D110_M",
      modelId: 2320,
      firmware: "4.31",
      hardware: "4.01",
      protocolVersion: 4,
      dpi: 203,
      headDots: 96,
      printDirection: "left",
      task: "D110M_V4",
    })
  })

  it("takes 300 dpi from protocol-4 capabilities, the head width only from what the library prints with", () => {
    const client = fakeClient(
      {
        protocolVersion: 4,
        softwareVersion: "4.31",
        capabilities: { printheadDpi: 300, printheadWidth: 142 },
      },
      2320
    )

    expect(identityOf(client, null)).toMatchObject({ dpi: 300, headDots: null })
  })

  it("has no model, task or dpi for an unknown model id", () => {
    const identity = identityOf(fakeClient({ protocolVersion: 4 }, 9999), "X1")

    expect(identity).toMatchObject({
      model: null,
      modelId: 9999,
      task: null,
      dpi: null,
    })
    expect(printerRefusal(identity, NIIMBOT)).toBe("unknown-task")
  })
})

describe("printerRefusal", () => {
  const fine: PrinterIdentity = {
    deviceName: "D110_M-H926023169",
    model: "D110_M",
    modelId: 2320,
    firmware: "4.31",
    hardware: "4.01",
    protocolVersion: 4,
    dpi: 203,
    headDots: 96,
    printDirection: "left",
    task: "D110M_V4",
  }

  it.each([
    [{}, null],
    [{ task: null }, "unknown-task"],
    [{ dpi: 300 }, "dpi"],
    [{ printDirection: "top" as const }, "direction"],
    [{ headDots: 80 }, "head"],
    [{ headDots: null, dpi: null }, null],
  ])("%o → %s", (change, refusal) => {
    expect(printerRefusal({ ...fine, ...change }, NIIMBOT)).toBe(refusal)
  })
})

describe("encodeLabel", () => {
  it("sends 320 rows along the feed of 96 dots across the head", () => {
    const encoded = encodeLabel(blankBitmap(320, 96), "left")

    expect([encoded.rows, encoded.cols]).toEqual([320, 96])
  })

  it("feeds the bitmap's left edge out first; its top row is the head's last dot", () => {
    const bitmap = blankBitmap(320, 96)
    inkRect(bitmap, { x: 5, y: 0, width: 1, height: 1 })

    const encoded = encodeLabel(bitmap, "left")
    const inked = encoded.rowsData.filter((row) => row.dataType === "pixels")

    expect(inked.map((row) => row.rowNumber)).toEqual([5])
    expect(Array.from(inked[0]?.rowDataBlack ?? [])).toEqual([
      ...Array.from({ length: 11 }, () => 0),
      0b0000_0001,
    ])
  })

  it("reads white past the bitmap (the encoder asks before checking)", () => {
    const source = new BitmapImageSource(blankBitmap(4, 4))

    expect(source.getPixelColor(10, 0, "left")).toBe(0xffffff)
    expect(source.getPixelColor(0, 10, "top")).toBe(0xffffff)
  })
})
