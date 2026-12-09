import type { PdfDelivery } from "@/components/labels/pdf-delivery"

/**
 * Object URLs and the share sheet for tests (jsdom has neither): records
 * what was created, revoked and shared; `shareFails` scripts a failure and
 * `shareCancelled` the sheet closed without a choice.
 *
 * @example const delivery = new FakePdfDelivery({ canShare: true })
 */
export class FakePdfDelivery implements PdfDelivery {
  readonly created: Blob[] = []
  readonly revoked: string[] = []
  readonly shared: File[] = []
  shareFails = false
  shareCancelled = false
  private readonly sharing: boolean

  constructor(options: { canShare?: boolean } = {}) {
    this.sharing = options.canShare ?? false
  }

  createUrl(blob: Blob): string {
    this.created.push(blob)
    return `blob:fake/${this.created.length}`
  }

  revokeUrl(url: string): void {
    this.revoked.push(url)
  }

  canShare(): boolean {
    return this.sharing
  }

  share(file: File): Promise<"shared" | "cancelled"> {
    if (this.shareFails) return Promise.reject(new Error("share target failed"))
    this.shared.push(file)
    return Promise.resolve(this.shareCancelled ? "cancelled" : "shared")
  }
}
