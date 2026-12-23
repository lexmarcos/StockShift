import type { RollLabelSetting } from "@/components/labels/roll-label-setting"

type ReadySetting = Extract<RollLabelSetting, { status: "ready" }>

/** The company prints one unit per roll label (the default); not hers to change. */
export const ONE_PER_LABEL: ReadySetting = {
  status: "ready",
  unitsPerLabel: 1,
  canChange: false,
}

/** The company prints two units per roll label; not hers to change. */
export const TWO_PER_LABEL: ReadySetting = {
  status: "ready",
  unitsPerLabel: 2,
  canChange: false,
}
