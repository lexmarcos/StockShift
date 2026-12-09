import { describe, expect, it } from "vitest"

import { showToast, type Notifier } from "./toasts"

class RecordingNotifier implements Notifier {
  readonly added: Array<Parameters<Notifier["add"]>[0]> = []
  add: Notifier["add"] = (options) => {
    this.added.push(options)
    return `toast-${this.added.length}`
  }
}

const undo = () => undefined

describe("showToast with an action", () => {
  it("adds the button, runs the action when pressed, and waits longer", () => {
    const notifier = new RecordingNotifier()

    showToast(notifier, {
      tone: "success",
      title: "Acesso de Bia desativado",
      action: { label: "Desfazer", onAction: undo },
    })

    const [added] = notifier.added
    expect(added?.actionProps?.children).toBe("Desfazer")
    expect(added?.timeout).toBe(8000)
    expect(added?.actionProps?.onClick).toBe(undo)
  })

  it("leaves plain notices without a button and with the default timeout", () => {
    const notifier = new RecordingNotifier()

    showToast(notifier, { tone: "success", title: "Papel criado" })

    expect(notifier.added[0]?.actionProps).toBeUndefined()
    expect(notifier.added[0]?.timeout).toBeUndefined()
  })
})
