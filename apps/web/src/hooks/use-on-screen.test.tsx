import { render } from "@testing-library/react"
import { useEffect, useLayoutEffect, type RefObject } from "react"
import { expect, it } from "vitest"

import { useOnScreen } from "@/hooks/use-on-screen"

/** Takes the ref out, as an answer's callback keeps it. */
function Sender({ keep }: { keep: (ref: RefObject<boolean>) => void }) {
  const onScreen = useOnScreen()
  useEffect(() => keep(onScreen), [keep, onScreen])
  return null
}

it("knows the screen is gone by the time the next one is there", () => {
  let kept: RefObject<boolean> | null = null
  const seen: Array<boolean | undefined> = []
  const keep = (ref: RefObject<boolean>) => {
    kept = ref
  }
  /** Layout effects run in the commit that took the other one away. */
  function Next() {
    useLayoutEffect(() => {
      seen.push(kept?.current)
    }, [])
    return null
  }
  const { rerender } = render(<Sender keep={keep} />)
  expect(kept).toEqual({ current: true })
  rerender(<Next />)
  expect(seen).toEqual([false])
})
