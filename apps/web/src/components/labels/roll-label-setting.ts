// The company's choice of how many units go on one label of the label
// printer's roll (Conta › Configurações, `GET /company/settings`). The
// screens that print read it and pass it to the overlay; the overlay waits
// for it before a roll that can print halves (printing the other format
// would waste a roll), and never for sheets.

/** 1 = one label per unit (the default); 2 = two halves cut apart. */
export type UnitsPerRollLabel = 1 | 2

export type RollLabelSetting =
  | { status: "loading" }
  | { status: "failed"; retry: () => void }
  | {
      status: "ready"
      unitsPerLabel: UnitsPerRollLabel
      /** Holds settings.manage: the overlay says where to change it. */
      canChange: boolean
    }
