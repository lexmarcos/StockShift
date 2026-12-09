import { HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import {
  activeVariants,
  checkBarcodes,
  checkLabels,
  checkNewVariants,
  checkProductFields,
  createProductBody,
  matchesQuery,
  patchProduct,
  patchVariant,
  storeVariant,
  updateProductBody,
  updateVariantBody,
  variantBody,
  type Rejection,
} from "@/testing/fake-catalog-products"
import {
  CatalogStore,
  photoView,
  variantView,
  type StoredPhoto,
  type StoredProduct,
} from "@/testing/fake-catalog-store"
import type {
  CatalogRoute,
  ProductFixture,
  RouteCall,
} from "@/testing/fake-catalog-types"
import { problem } from "@/testing/fake-http"

type On = (
  method: "get" | "post" | "patch" | "delete",
  path: string,
  route: CatalogRoute,
  answer: (call: RouteCall) => Response | Promise<Response>
) => HttpHandler

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024
export const MAX_PHOTOS = 8

/** Smallest valid PNG (1×1), what photo fixtures and `GET /photos` serve. */
export const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44,
  0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0,
  13, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0, 1, 0, 0, 5, 0, 1, 0x0d, 0x0a,
  0x2d, 0xb4, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
])

/** Content sniffing, like the API: the declared type isn't trusted. */
function sniffImage(bytes: Uint8Array): string | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b)
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png"
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg"
  const riff = String.fromCharCode(...bytes.slice(0, 4))
  const webp = String.fromCharCode(...bytes.slice(8, 12))
  if (riff === "RIFF" && webp === "WEBP") return "image/webp"
  return null
}

/** PNG size from its IHDR; other formats get a plausible square. */
function imageSize(bytes: Uint8Array, type: string) {
  if (type !== "image/png" || bytes.length < 24)
    return { width: 1200, height: 1200 }
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

function reject(rejection: Rejection): Response {
  return problem(rejection.status, rejection.detail)
}

const reorderBody = z.strictObject({ photo_ids: z.array(z.string()) })

/** The product, variant, price, barcode and photo routes of FakeCatalogApi. */
export class CatalogProductRoutes {
  private readonly store: CatalogStore

  constructor(store: CatalogStore) {
    this.store = store
  }

  seed(
    fixture: ProductFixture,
    refs: { brandId: string | null; categoryId: string | null }
  ): void {
    const by = { id: "seed", name: "Ana Souza" }
    const product: StoredProduct = {
      id: fixture.id ?? this.store.nextId("product"),
      name: fixture.name,
      description: fixture.description ?? null,
      brandId: refs.brandId,
      categoryId: refs.categoryId,
      tagIds: this.store.tagIdsFor(fixture.tags ?? []),
      photos: [],
      variants: (fixture.variants ?? [{ price: 3990 }]).map((v) => ({
        ...storeVariant(
          this.store,
          {
            label: v.label ?? null,
            sale_price_cents: v.price,
            weight_grams: v.weight ?? null,
            barcodes: v.barcodes ?? [],
          },
          by
        ),
        ...(v.id ? { id: v.id } : {}),
        archived: v.archived ?? false,
      })),
      archived: fixture.archived ?? false,
      created_at: this.store.now(),
      updated_at: this.store.now(),
    }
    for (let i = 0; i < (fixture.photos ?? 0); i += 1)
      product.photos.push(this.photo(TINY_PNG, "image/png"))
    this.store.products.push(product)
  }

  handlers(on: On): HttpHandler[] {
    return [
      on("get", "/catalog/products", "products", (c) => this.list(c)),
      on("get", "/catalog/products/:id", "product", (c) =>
        this.withProduct(c, (p) => this.json(p))
      ),
      on("post", "/catalog/products", "createProduct", (c) => this.create(c)),
      on("patch", "/catalog/products/:id", "updateProduct", (c) =>
        this.withProduct(c, (p) => this.update(p, c))
      ),
      on("post", "/catalog/products/:id/archive", "archiveProduct", (c) =>
        this.withProduct(c, (p) => this.setArchived(p, true))
      ),
      on("post", "/catalog/products/:id/unarchive", "unarchiveProduct", (c) =>
        this.withProduct(c, (p) => this.setArchived(p, false))
      ),
      on("post", "/catalog/products/:id/variants", "createVariant", (c) =>
        this.withProduct(c, (p) => this.addVariant(p, c))
      ),
      on("patch", "/catalog/variants/:id", "updateVariant", (c) =>
        this.withVariant(c, (p, v) => this.updateVariant(p, v, c))
      ),
      on("post", "/catalog/variants/:id/archive", "archiveVariant", (c) =>
        this.withVariant(c, (p, v) => this.archiveVariant(p, v, true))
      ),
      on("post", "/catalog/variants/:id/unarchive", "unarchiveVariant", (c) =>
        this.withVariant(c, (p, v) => this.archiveVariant(p, v, false))
      ),
      on("get", "/catalog/variants/:id/prices", "variantPrices", (c) =>
        this.withVariant(c, (_, v) => HttpResponse.json(v.prices))
      ),
      on("get", "/catalog/barcodes/:code", "barcode", (c) => this.barcode(c)),
      on("post", "/catalog/products/:id/photos", "uploadPhoto", (c) =>
        this.withProduct(c, (p) => this.upload(p, c))
      ),
      on("delete", "/catalog/photos/:id", "deletePhoto", (c) =>
        this.deletePhoto(c)
      ),
      on("patch", "/catalog/products/:id/photos/order", "reorderPhotos", (c) =>
        this.withProduct(c, (p) => this.reorder(p, c))
      ),
      on("get", "/catalog/photos/:id", "photo", (c) => this.photoBytes(c)),
    ]
  }

  private json(product: StoredProduct, status = 200): Response {
    return HttpResponse.json(this.store.productView(product), { status })
  }

  private withProduct(
    call: RouteCall,
    answer: (product: StoredProduct) => Response | Promise<Response>
  ): Response | Promise<Response> {
    const product = this.store.products.find((p) => p.id === call.params.id)
    if (!product) return problem(404, `product ${call.params.id} not found`)
    return answer(product)
  }

  private withVariant(
    call: RouteCall,
    answer: (
      product: StoredProduct,
      variant: StoredProduct["variants"][number]
    ) => Response
  ): Response {
    for (const product of this.store.products) {
      const variant = product.variants.find((v) => v.id === call.params.id)
      if (variant) return answer(product, variant)
    }
    return problem(404, `variant ${call.params.id} not found`)
  }

  private list({ query }: RouteCall): Response {
    const limit = Math.min(Number(query.get("limit") ?? 30), 100)
    const start = Number(query.get("cursor") ?? 0)
    const matching = this.store.products
      .filter((product) => matchesQuery(this.store, product, query))
      .toSorted((a, b) => a.name.localeCompare(b.name, "pt-BR"))
    const page = matching.slice(start, start + limit)
    const next = start + limit < matching.length ? String(start + limit) : null
    return HttpResponse.json({
      items: page.map((product) => this.store.summary(product)),
      next_cursor: next,
    })
  }

  private create({ body, by }: RouteCall): Response {
    const input = createProductBody.parse(body)
    const invalid =
      checkProductFields(this.store, input) ??
      checkNewVariants(this.store, input.variants)
    if (invalid) return reject(invalid)
    const product: StoredProduct = {
      id: this.store.nextId("product"),
      name: "",
      description: null,
      brandId: null,
      categoryId: null,
      tagIds: [],
      photos: [],
      variants: input.variants.map((v) => storeVariant(this.store, v, by)),
      archived: false,
      created_at: this.store.now(),
      updated_at: "",
    }
    patchProduct(this.store, product, input)
    this.store.products.push(product)
    return this.json(product, 201)
  }

  private update(product: StoredProduct, { body }: RouteCall): Response {
    const input = updateProductBody.parse(body)
    const invalid = checkProductFields(this.store, input)
    if (invalid) return reject(invalid)
    patchProduct(this.store, product, input)
    return this.json(product)
  }

  private setArchived(product: StoredProduct, archived: boolean): Response {
    product.archived = archived
    product.updated_at = this.store.now()
    return this.json(product)
  }

  private addVariant(
    product: StoredProduct,
    { body, by }: RouteCall
  ): Response {
    const input = variantBody.parse(body)
    const labels = [...activeVariants(product).map((v) => v.label), input.label]
    const invalid = checkLabels(labels) ?? checkNewVariants(this.store, [input])
    if (invalid) return reject(invalid)
    const variant = storeVariant(this.store, input, by)
    product.variants.push(variant)
    return HttpResponse.json(variantView(variant), { status: 201 })
  }

  private updateVariant(
    product: StoredProduct,
    variant: StoredProduct["variants"][number],
    { body, by }: RouteCall
  ): Response {
    const input = updateVariantBody.parse(body)
    const labels = activeVariants(product).map((v) =>
      v.id === variant.id && input.label !== undefined ? input.label : v.label
    )
    const invalid =
      (variant.archived ? null : checkLabels(labels)) ??
      checkBarcodes(this.store, input.barcodes ?? [], "variant", variant.id)
    if (invalid) return reject(invalid)
    if (input.sale_price_cents !== undefined && input.sale_price_cents < 0)
      return problem(422, "sale_price_cents: must be ≥ 0")
    patchVariant(this.store, variant, input, by)
    return HttpResponse.json(variantView(variant))
  }

  private archiveVariant(
    product: StoredProduct,
    variant: StoredProduct["variants"][number],
    archived: boolean
  ): Response {
    const active = activeVariants(product)
    if (archived && !variant.archived && active.length === 1)
      return problem(409, "can't archive the last active variant of a product")
    variant.archived = archived
    return HttpResponse.json(variantView(variant))
  }

  private barcode({ params }: RouteCall): Response {
    const owner = this.store.barcodeOwner(params.code ?? "")
    if (!owner) return problem(404, `no variant has barcode ${params.code}`)
    return HttpResponse.json({
      product: this.store.summary(owner.product),
      variant: variantView(owner.variant),
    })
  }

  private photo(bytes: Uint8Array, type: string): StoredPhoto {
    const id = this.store.nextId("photo")
    const size = imageSize(bytes, type)
    return {
      id,
      url: `/catalog/photos/${id}`,
      content_type: type,
      ...size,
      bytes,
    }
  }

  private async upload(product: StoredProduct, { form }: RouteCall) {
    const file = form?.get("file")
    if (!file || typeof file === "string")
      return problem(422, "file: missing multipart field")
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (bytes.length > MAX_PHOTO_BYTES)
      return problem(413, "photo is larger than 5 MB")
    const type = sniffImage(bytes)
    if (!type) return problem(415, "photo must be JPEG, PNG or WebP")
    if (product.photos.length >= MAX_PHOTOS)
      return problem(409, "a product has at most 8 photos")
    const photo = this.photo(bytes, type)
    product.photos.push(photo)
    return HttpResponse.json(photoView(photo), { status: 201 })
  }

  private deletePhoto({ params }: RouteCall): Response {
    for (const product of this.store.products) {
      const index = product.photos.findIndex((p) => p.id === params.id)
      if (index === -1) continue
      product.photos.splice(index, 1)
      return new HttpResponse(null, { status: 204 })
    }
    return problem(404, `photo ${params.id} not found`)
  }

  private reorder(product: StoredProduct, { body }: RouteCall): Response {
    const { photo_ids } = reorderBody.parse(body)
    const current = product.photos.map((photo) => photo.id).toSorted()
    if (JSON.stringify(photo_ids.toSorted()) !== JSON.stringify(current))
      return problem(
        422,
        "photo_ids: must list every photo of the product once"
      )
    product.photos = product.photos.toSorted(
      (a, b) => photo_ids.indexOf(a.id) - photo_ids.indexOf(b.id)
    )
    return HttpResponse.json(product.photos.map((photo) => photoView(photo)))
  }

  private photoBytes({ params }: RouteCall): Response {
    const photo = this.store.products
      .flatMap((product) => product.photos)
      .find((candidate) => candidate.id === params.id)
    if (!photo) return problem(404, `photo ${params.id} not found`)
    return new HttpResponse(photo.bytes, {
      headers: {
        "Content-Type": photo.content_type,
        "Cache-Control": "private, max-age=86400",
      },
    })
  }
}
