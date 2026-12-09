import {
  DEFAULT_LABEL_LAYOUT_ID,
  isLabelLayoutId,
  LABEL_LAYOUTS,
  type LabelLayoutId,
} from "./label-layouts"

// The sheet she printed on last time, on this device: her label stock
// doesn't change between entries.

const STORAGE_KEY = "stockshift.labels.layout"

/**
 * The last layout chosen here, or the default (also when storage is
 * blocked, e.g. Safari private browsing, or the saved one isn't offered).
 *
 * @example const [layoutId, setLayoutId] = useState(rememberedLayoutId)
 */
export function rememberedLayoutId(): LabelLayoutId {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) ?? ""
    return isLabelLayoutId(saved) && LABEL_LAYOUTS[saved].offered
      ? saved
      : DEFAULT_LABEL_LAYOUT_ID
  } catch {
    return DEFAULT_LABEL_LAYOUT_ID
  }
}

/** @example rememberLayoutId("pimaco-a4251") */
export function rememberLayoutId(id: LabelLayoutId): void {
  try {
    localStorage.setItem(STORAGE_KEY, id)
  } catch {
    // Storage blocked: she picks the sheet again next time; nothing breaks.
  }
}
