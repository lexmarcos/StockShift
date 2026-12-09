import { showToast, type Notifier } from "@/lib/toasts"

// Registration and update flow of the service worker built by
// vite-plugin-pwa (`build/pwa.ts`). A new version installs in the background
// and waits; the app offers "Atualizar" and reloads only when pressed, so an
// update never interrupts a half-filled form.

/** The parts of `navigator.serviceWorker` this module uses. */
export type WorkerContainer = {
  readonly controller: unknown
  register(
    url: string,
    options: RegistrationOptions
  ): Promise<WorkerRegistration>
  addEventListener(type: "controllerchange", listener: () => void): void
}

export type WorkerRegistration = {
  readonly waiting: WaitingWorker | null
  readonly installing: WaitingWorker | null
  update(): Promise<unknown>
  addEventListener(type: "updatefound", listener: () => void): void
}

export type WaitingWorker = {
  readonly state: ServiceWorkerState
  postMessage(message: { type: "SKIP_WAITING" }): void
  addEventListener(type: "statechange", listener: () => void): void
}

export type ServiceWorkerHost = {
  container: WorkerContainer
  /** Fires when the app comes back to the screen: the moment to look for updates. */
  onVisible: (listener: () => void) => void
  reload: () => void
}

export const SERVICE_WORKER_URL = "/sw.js"
export const UPDATE_TOAST_ID = "app-update"

/**
 * Registers the worker and offers waiting updates as a toast.
 *
 * @example await registerServiceWorker(browserServiceWorkerHost(), toastManager)
 */
export async function registerServiceWorker(
  host: ServiceWorkerHost,
  notifier: Notifier
): Promise<void> {
  let updateRequested = false
  host.container.addEventListener("controllerchange", () => {
    // Also fires when a first install takes over; only reload when asked.
    if (updateRequested) host.reload()
  })
  const offer = (worker: WaitingWorker) =>
    offerUpdate(notifier, () => {
      updateRequested = true
      // A ServiceWorker's postMessage has no targetOrigin (that's window's).
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      worker.postMessage({ type: "SKIP_WAITING" })
    })
  const registration = await host.container.register(SERVICE_WORKER_URL, {
    scope: "/",
  })
  watchForWaitingWorker(registration, host.container, offer)
  // An installed app is rarely navigated, so the browser's own update check
  // (on navigation) would hardly run: check whenever it comes back.
  host.onVisible(() => {
    registration.update().catch(() => {}) // offline: try next time
  })
}

function watchForWaitingWorker(
  registration: WorkerRegistration,
  container: WorkerContainer,
  offer: (worker: WaitingWorker) => void
): void {
  // No controller = first install: nothing older to replace.
  const isUpdate = () => container.controller !== null
  if (registration.waiting && isUpdate()) offer(registration.waiting)
  registration.addEventListener("updatefound", () => {
    const worker = registration.installing
    worker?.addEventListener("statechange", () => {
      if (worker.state === "installed" && isUpdate()) offer(worker)
    })
  })
}

function offerUpdate(notifier: Notifier, update: () => void): void {
  showToast(notifier, {
    id: UPDATE_TOAST_ID,
    tone: "info",
    title: "Nova versão disponível",
    action: { label: "Atualizar", onAction: update, persistent: true },
  })
}

/**
 * The real browser: `navigator.serviceWorker`, page visibility, reload.
 *
 * @example registerServiceWorker(browserServiceWorkerHost(), toastManager)
 */
export function browserServiceWorkerHost(
  container: ServiceWorkerContainer
): ServiceWorkerHost {
  return {
    container,
    onVisible: (listener) =>
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") listener()
      }),
    reload: () => window.location.reload(),
  }
}
