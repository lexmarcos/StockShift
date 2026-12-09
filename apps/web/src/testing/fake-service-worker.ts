import type {
  ServiceWorkerHost,
  WaitingWorker,
  WorkerContainer,
  WorkerRegistration,
} from "@/lib/service-worker"

/** A service worker going through install states; records its messages. */
export class FakeWorker implements WaitingWorker {
  state: ServiceWorkerState = "installing"
  readonly messages: unknown[] = []
  private readonly listeners: Array<() => void> = []

  postMessage(message: { type: "SKIP_WAITING" }): void {
    this.messages.push(message)
  }

  addEventListener(_type: "statechange", listener: () => void): void {
    this.listeners.push(listener)
  }

  becomes(state: ServiceWorkerState): void {
    this.state = state
    for (const listener of this.listeners) listener()
  }
}

/** The registration the fake container hands out. */
export class FakeRegistration implements WorkerRegistration {
  waiting: FakeWorker | null = null
  installing: FakeWorker | null = null
  updateChecks = 0
  private readonly updateFound: Array<() => void> = []

  update(): Promise<unknown> {
    this.updateChecks += 1
    return Promise.resolve()
  }

  addEventListener(_type: "updatefound", listener: () => void): void {
    this.updateFound.push(listener)
  }

  /** A new version starts installing (the browser found a changed sw.js). */
  findUpdate(): FakeWorker {
    const worker = new FakeWorker()
    this.installing = worker
    for (const listener of this.updateFound) listener()
    return worker
  }
}

/** `navigator.serviceWorker`: `controller` is the version running the page. */
export class FakeWorkerContainer implements WorkerContainer {
  controller: unknown
  readonly registration = new FakeRegistration()
  readonly registered: string[] = []
  private readonly controllerChange: Array<() => void> = []

  constructor(controlled: boolean) {
    this.controller = controlled ? {} : null
  }

  register(url: string): Promise<WorkerRegistration> {
    this.registered.push(url)
    return Promise.resolve(this.registration)
  }

  addEventListener(_type: "controllerchange", listener: () => void): void {
    this.controllerChange.push(listener)
  }

  /** A new version activated and took over the page. */
  takeOver(): void {
    this.controller = {}
    for (const listener of this.controllerChange) listener()
  }
}

/**
 * Named fake for `navigator.serviceWorker` plus the page around it:
 * `controlled` says whether an older version already runs the page,
 * `takeOver()` is the new version activating, `show()` the app coming back
 * to the screen, `reloads` counts page reloads.
 *
 * @example const host = new FakeServiceWorkerHost({ controlled: true })
 */
export class FakeServiceWorkerHost implements ServiceWorkerHost {
  readonly container: FakeWorkerContainer
  reloads = 0
  private readonly visible: Array<() => void> = []

  constructor({ controlled }: { controlled: boolean }) {
    this.container = new FakeWorkerContainer(controlled)
  }

  get registration(): FakeRegistration {
    return this.container.registration
  }

  get registered(): string[] {
    return this.container.registered
  }

  onVisible = (listener: () => void): void => {
    this.visible.push(listener)
  }

  reload = (): void => {
    this.reloads += 1
  }

  takeOver(): void {
    this.container.takeOver()
  }

  show(): void {
    for (const listener of this.visible) listener()
  }
}
