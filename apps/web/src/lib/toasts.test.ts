import { describe, expect, it } from "vitest"

import { showToast, type Notifier } from "./toasts"

/** Records what would have been shown. */
class RecordingNotifier implements Notifier {
  readonly added: Array<Parameters<Notifier["add"]>[0]> = []
  add: Notifier["add"] = (options) => {
    this.added.push(options)
    return options.id ?? `toast-${this.added.length}`
  }
}

describe("showToast", () => {
  it("shows the title with its tone, announced politely", () => {
    const notifier = new RecordingNotifier()

    showToast(notifier, { tone: "success", title: "Senha alterada" })

    expect(notifier.added).toEqual([
      {
        id: undefined,
        type: "success",
        title: "Senha alterada",
        priority: "low",
      },
    ])
  })

  it.each(["warning", "error"] as const)(
    "interrupts screen readers for a %s",
    (tone) => {
      const notifier = new RecordingNotifier()

      showToast(notifier, { tone, title: "Algo", id: "unico" })

      expect(notifier.added[0]).toMatchObject({ id: "unico", priority: "high" })
    }
  )
})
