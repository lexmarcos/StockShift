import { RouterProvider } from "react-router"

import { createQueryClient } from "@/lib/react-query"
import { createToasts, type Notifier } from "@/lib/toasts"

import { AppProvider } from "./provider"
import { createAppRouter } from "./router"

const queryClient = createQueryClient()
const router = createAppRouter()
const toastManager = createToasts()

/**
 * Production builds only: dev and tests run without a service worker (a
 * cached shell would hide code changes). Registered after `load`, from its
 * own chunk, so it costs the first screen nothing.
 */
function startServiceWorker(notifier: Notifier): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return
  const { serviceWorker } = navigator
  window.addEventListener(
    "load",
    () => {
      import("@/lib/service-worker")
        .then(({ registerServiceWorker, browserServiceWorkerHost }) =>
          registerServiceWorker(
            browserServiceWorkerHost(serviceWorker),
            notifier
          )
        )
        .catch((error: unknown) =>
          console.error("service worker registration failed", error)
        )
    },
    { once: true }
  )
}

startServiceWorker(toastManager)

export function App() {
  return (
    <AppProvider queryClient={queryClient} toastManager={toastManager}>
      <RouterProvider router={router} />
    </AppProvider>
  )
}
