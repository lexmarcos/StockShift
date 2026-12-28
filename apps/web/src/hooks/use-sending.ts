import {
  useIsMutating,
  useMutation,
  useQueryClient,
  type MutationKey,
} from "@tanstack/react-query"

import { useOnScreen } from "@/hooks/use-on-screen"

/**
 * Sends a write whose draft was locked on the device first
 * (`useSavedDraft`), and says what came of it even when its screen is gone:
 * these callbacks belong to the mutation, not to the `mutate` call, whose
 * own never run after an unmount. `deliver` settles the draft itself, before
 * anything is said. One at a time per `mutationKey`: a second tap before the
 * button shows it is busy sends nothing. Without a connection it fails at
 * once instead of waiting for one with the draft locked: the retry is hers,
 * and safe.
 *
 * `onItsWay`: one is being sent, from here or from a screen she left.
 *
 * @example const { send, onItsWay, error, reset } = useSending({ mutationKey, deliver, onAnswer, onFailure, onSettled })
 */
export function useSending<Sent, Answer>(options: {
  mutationKey: MutationKey
  deliver: (sent: Sent) => Promise<Answer>
  onAnswer: (answer: Answer, sent: Sent, onScreen: boolean) => void
  onFailure: (error: unknown, sent: Sent, onScreen: boolean) => void
  /** The answer changed what other screens show. */
  onSettled?: () => void
}) {
  const { mutationKey, deliver } = options
  const queryClient = useQueryClient()
  const onScreen = useOnScreen()
  const onItsWay = useIsMutating({ mutationKey }) > 0
  const mutation = useMutation({
    mutationKey,
    mutationFn: deliver,
    networkMode: "always",
    onSuccess: (answer, sent) =>
      options.onAnswer(answer, sent, onScreen.current),
    onError: (error, sent) => options.onFailure(error, sent, onScreen.current),
    onSettled: () => options.onSettled?.(),
  })
  const send = (prepare: () => Sent, onFailed?: () => void) => {
    if (queryClient.isMutating({ mutationKey }) > 0) return
    mutation.mutate(prepare(), { onError: () => onFailed?.() })
  }
  return {
    /**
     * `prepare` locks the draft and says what goes out; not run when one is
     * on its way. `onFailed` runs once a failure is on this screen.
     */
    send,
    onItsWay,
    /** What the last send from this screen ended in. */
    error: mutation.error,
    reset: mutation.reset,
  }
}
