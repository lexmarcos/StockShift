import { screen } from "@testing-library/react"

const TOAST_TITLE = "[data-slot=toast-title]"

/**
 * The title of the toast reading `title`. Matched by its slot, not its role:
 * Base UI keeps urgent toasts out of the accessibility tree until focused
 * (a hidden alert copy is announced instead), so ByRole can't name them.
 *
 * @example expect(await findToast("Senha alterada")).toBeVisible()
 */
export function findToast(title: string): Promise<HTMLElement> {
  return screen.findByText(title, { selector: TOAST_TITLE })
}

/**
 * Every toast on screen reading `title`, to prove a notice didn't stack.
 *
 * @example expect(queryToasts("Sua sessão terminou. Entre de novo.")).toHaveLength(1)
 */
export function queryToasts(title: string): HTMLElement[] {
  return screen.queryAllByText(title, { selector: TOAST_TITLE })
}
