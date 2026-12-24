import { http, HttpResponse, type HttpHandler } from "msw"
import { z } from "zod"

import { apiUrl } from "@/testing/api-url"
import type { FakeAuthApi } from "@/testing/fake-auth-api"
import {
  notFound,
  parseCatalogName,
  type Rejection,
} from "@/testing/fake-catalog-rules"
import {
  CatalogStore,
  nameKey,
  type StoredProduct,
} from "@/testing/fake-catalog-store"
import { createHold, problem, type Hold } from "@/testing/fake-http"
import type { NamedRef } from "@/types/api"

import { CatalogProductRoutes } from "./fake-catalog-product-routes"
import type {
  CatalogFailure,
  CatalogRoute,
  ProductFixture,
  RouteCall,
} from "./fake-catalog-types"
import { FakePhotoReader } from "./fake-photo-reader"

export type { CatalogFailure, CatalogRoute, ProductFixture, RouteCall }

type Answer = (call: RouteCall) => Response | Promise<Response>

const READS: ReadonlySet<CatalogRoute> = new Set<CatalogRoute>([
  "brands",
  "categories",
  "tags",
  "products",
  "productsNamed",
  "product",
  "variantPrices",
  "barcode",
  "photo",
])

const nameBody = z.strictObject({ name: z.string() })
const categoryBody = z.strictObject({
  name: z.string(),
  parent_id: z.string().nullable().optional(),
})

const SUGGESTED_BRANDS = ["Avon", "Natura", "O Boticário", "Eudora"]
const SUGGESTED_CATEGORIES: ReadonlyArray<[string, string[]]> = [
  ["Perfumes", ["Masculino", "Feminino"]],
  ["Hidratantes", ["Masculino", "Feminino"]],
  ["Maquiagem", []],
  ["Cabelos", []],
  ["Sabonetes", []],
  ["Infantil", []],
]

/**
 * In-memory stand-in for the API's `/catalog` routes (apps/api/openapi.json),
 * sharing the session of a `FakeAuthApi`: 401 without a session, 403 on
 * writes without `catalog.manage`. It enforces the API's rules with its
 * exact English details (apps/api/crates/catalog: `app/error.rs` and the
 * domain crate): 60-character names unique ignoring case, two category
 * levels, in-use deletes, GTIN check digit, barcodes unique company-wide as
 * GTIN-14, labels on 2+ active variants (and "label the existing variant
 * first" on an add), the last active variant, 50 variants per create, 20
 * tags, net content of 1..1,000,000 tenths of g or ml, photo type, size
 * (413), sides and count.
 *
 * @example
 * const catalog = new FakeCatalogApi(auth).withBrand("Natura").withProduct({ name: "Kaiak", brand: "Natura" })
 * renderApp("/produtos", { api: auth, catalog })
 */
export class FakeCatalogApi {
  readonly requests: Array<{
    route: CatalogRoute
    params: Record<string, string>
    body: unknown
  }> = []
  readonly store = new CatalogStore()
  private readonly failures = new Map<CatalogRoute, CatalogFailure>()
  private readonly holds = new Map<CatalogRoute, Hold>()
  private readonly auth: FakeAuthApi
  private readonly productRoutes = new CatalogProductRoutes(this.store)
  /** `POST /catalog/photo-readings`: 503 (not configured) until scripted. */
  readonly photoReader = new FakePhotoReader()

  constructor(auth: FakeAuthApi) {
    this.auth = auth
  }

  withBrand(name: string, id = this.store.nextId("brand")): this {
    this.store.brands.push({ id, name })
    return this
  }

  withCategory(name: string, parent?: string): this {
    const parentId = parent ? this.categoryNamed(parent).id : null
    this.store.categories.push({
      id: this.store.nextId("category"),
      name,
      parent_id: parentId,
    })
    return this
  }

  withProduct(fixture: ProductFixture): this {
    this.productRoutes.seed(fixture, {
      brandId: fixture.brand ? this.brandNamed(fixture.brand).id : null,
      categoryId: fixture.category
        ? this.categoryNamed(fixture.category).id
        : null,
    })
    return this
  }

  brandNamed(name: string): NamedRef {
    const brand = this.store.brands.find((b) => b.name === name)
    if (!brand) throw new Error(`FakeCatalogApi has no brand "${name}"`)
    return brand
  }

  categoryNamed(name: string): NamedRef {
    const category = this.store.categories.find((c) => c.name === name)
    if (!category) throw new Error(`FakeCatalogApi has no category "${name}"`)
    return category
  }

  productNamed(name: string): StoredProduct {
    const product = this.store.products.find((p) => p.name === name)
    if (!product) throw new Error(`FakeCatalogApi has no product "${name}"`)
    return product
  }

  failWith(route: CatalogRoute, failure: CatalogFailure): this {
    this.failures.set(route, failure)
    return this
  }

  recover(route: CatalogRoute): this {
    this.failures.delete(route)
    return this
  }

  hold(route: CatalogRoute): () => void {
    const hold = createHold()
    this.holds.set(route, hold)
    return hold.release
  }

  /** Requests to `route`, oldest first. */
  requestsTo(route: CatalogRoute) {
    return this.requests.filter((request) => request.route === route)
  }

  handlers(): HttpHandler[] {
    const on = (
      method: "get" | "post" | "patch" | "delete",
      path: string,
      route: CatalogRoute,
      answer: Answer
    ) =>
      http[method](apiUrl(path), ({ request, params }) =>
        this.handle(route, request, params, answer)
      )
    const p = this.productRoutes
    return [
      on("get", "/catalog/brands", "brands", () => this.listBrands()),
      on("post", "/catalog/brands", "createBrand", (c) => this.createBrand(c)),
      on("post", "/catalog/brands/suggested", "suggestedBrands", () =>
        this.suggestBrands()
      ),
      on("patch", "/catalog/brands/:id", "renameBrand", (c) =>
        this.renameBrand(c)
      ),
      on("delete", "/catalog/brands/:id", "deleteBrand", (c) =>
        this.deleteBrand(c)
      ),
      on("get", "/catalog/categories", "categories", () =>
        HttpResponse.json(this.store.categoryTree())
      ),
      on("post", "/catalog/categories", "createCategory", (c) =>
        this.createCategory(c)
      ),
      on("post", "/catalog/categories/suggested", "suggestedCategories", () =>
        this.suggestCategories()
      ),
      on("patch", "/catalog/categories/:id", "renameCategory", (c) =>
        this.renameCategory(c)
      ),
      on("delete", "/catalog/categories/:id", "deleteCategory", (c) =>
        this.deleteCategory(c)
      ),
      on("get", "/catalog/tags", "tags", () =>
        HttpResponse.json(this.store.tagList())
      ),
      on("delete", "/catalog/tags/:id", "deleteTag", (c) => this.deleteTag(c)),
      on("post", "/catalog/photo-readings", "photoReading", (c) =>
        this.photoReader.read(c)
      ),
      ...p.handlers(on),
    ]
  }

  private async handle(
    route: CatalogRoute,
    request: Request,
    params: Record<string, string | readonly string[] | undefined>,
    answer: Answer
  ): Promise<Response> {
    const call = await this.readCall(request, params)
    this.requests.push({ route, params: call.params, body: call.body })
    const hold = this.holds.get(route)
    this.holds.delete(route)
    await hold?.promise
    const me = this.auth.sessionUser()
    if (me === null) return problem(401, "authentication required")
    const failure = this.failures.get(route)
    if (failure === "network") return HttpResponse.error()
    if (failure)
      return problem(failure.status, failure.detail ?? "scripted failure")
    if (!READS.has(route) && !me.permissions.includes("catalog.manage"))
      return problem(403, "missing permission: catalog.manage")
    return answer({ ...call, by: { id: me.user_id, name: me.display_name } })
  }

  private async readCall(
    request: Request,
    raw: Record<string, string | readonly string[] | undefined>
  ): Promise<Omit<RouteCall, "by">> {
    const params: Record<string, string> = {}
    for (const [key, value] of Object.entries(raw)) params[key] = String(value)
    const query = new URL(request.url).searchParams
    const type = request.headers.get("Content-Type") ?? ""
    if (type.startsWith("multipart/form-data")) {
      return { body: undefined, form: await request.formData(), params, query }
    }
    const text = await request.text()
    const body: unknown = text === "" ? undefined : JSON.parse(text)
    return { body, form: null, params, query }
  }

  // --- brands

  private listBrands(): Response {
    return HttpResponse.json(this.store.brandList())
  }

  private brandNameTaken(name: string, exceptId?: string): Rejection | null {
    const taken = this.store.brands.some(
      (brand) => brand.id !== exceptId && nameKey(brand.name) === nameKey(name)
    )
    return taken
      ? { status: 409, detail: "a brand with this name already exists" }
      : null
  }

  private createBrand({ body }: RouteCall): Response {
    const parsed = parseCatalogName("name", nameBody.parse(body).name)
    if (!parsed.ok) return reply(parsed.rejection)
    const name = parsed.value
    const taken = this.brandNameTaken(name)
    if (taken) return reply(taken)
    const brand = { id: this.store.nextId("brand"), name }
    this.store.brands.push(brand)
    return HttpResponse.json(this.store.brandView(brand), { status: 201 })
  }

  private suggestBrands(): Response {
    for (const name of SUGGESTED_BRANDS) {
      if (!this.brandNameTaken(name)) this.withBrand(name)
    }
    return HttpResponse.json(this.store.brandList())
  }

  private renameBrand({ body, params }: RouteCall): Response {
    const parsed = parseCatalogName("name", nameBody.parse(body).name)
    if (!parsed.ok) return reply(parsed.rejection)
    const brand = this.store.brands.find((b) => b.id === params.id)
    if (!brand) return reply(notFound("brand", params.id ?? ""))
    const taken = this.brandNameTaken(parsed.value, brand.id)
    if (taken) return reply(taken)
    brand.name = parsed.value
    return HttpResponse.json(this.store.brandView(brand))
  }

  private deleteBrand({ params }: RouteCall): Response {
    const index = this.store.brands.findIndex((b) => b.id === params.id)
    if (index === -1) return reply(notFound("brand", params.id ?? ""))
    if (this.store.products.some((p) => p.brandId === params.id))
      return problem(
        409,
        `brand ${params.id} is in use; move its products to another brand first`
      )
    this.store.brands.splice(index, 1)
    return new HttpResponse(null, { status: 204 })
  }

  // --- categories

  private siblingTaken(
    name: string,
    parentId: string | null,
    exceptId?: string
  ): Rejection | null {
    const taken = this.store.categories.some(
      (c) =>
        c.id !== exceptId &&
        c.parent_id === parentId &&
        nameKey(c.name) === nameKey(name)
    )
    return taken
      ? {
          status: 409,
          detail: "a category at this level with this name already exists",
        }
      : null
  }

  private createCategory({ body }: RouteCall): Response {
    const input = categoryBody.parse(body)
    const parsed = parseCatalogName("name", input.name)
    if (!parsed.ok) return reply(parsed.rejection)
    const parentId = input.parent_id ?? null
    const parent = this.store.categories.find((c) => c.id === parentId)
    if (parentId && !parent) return reply(notFound("category", parentId))
    if (parent?.parent_id)
      return problem(
        422,
        `parent category ${parent.id} is a subcategory (or no longer exists); categories have two levels`
      )
    const taken = this.siblingTaken(parsed.value, parentId)
    if (taken) return reply(taken)
    const category = {
      id: this.store.nextId("category"),
      name: parsed.value,
      parent_id: parentId,
    }
    this.store.categories.push(category)
    return HttpResponse.json(this.store.categoryNode(category), { status: 201 })
  }

  private suggestCategories(): Response {
    for (const [name, children] of SUGGESTED_CATEGORIES) {
      if (!this.siblingTaken(name, null)) this.withCategory(name)
      const parent = this.store.categories.find(
        (c) => c.parent_id === null && nameKey(c.name) === nameKey(name)
      )
      for (const child of children) {
        if (parent && !this.siblingTaken(child, parent.id))
          this.store.categories.push({
            id: this.store.nextId("category"),
            name: child,
            parent_id: parent.id,
          })
      }
    }
    return HttpResponse.json(this.store.categoryTree())
  }

  private renameCategory({ body, params }: RouteCall): Response {
    const parsed = parseCatalogName("name", nameBody.parse(body).name)
    if (!parsed.ok) return reply(parsed.rejection)
    const category = this.store.categories.find((c) => c.id === params.id)
    if (!category) return reply(notFound("category", params.id ?? ""))
    const taken = this.siblingTaken(
      parsed.value,
      category.parent_id,
      category.id
    )
    if (taken) return reply(taken)
    category.name = parsed.value
    return HttpResponse.json(this.store.categoryNode(category))
  }

  private deleteCategory({ params }: RouteCall): Response {
    const index = this.store.categories.findIndex((c) => c.id === params.id)
    if (index === -1) return reply(notFound("category", params.id ?? ""))
    const products = this.store.products.some((p) => p.categoryId === params.id)
    const children = this.store.categories.some(
      (c) => c.parent_id === params.id
    )
    if (products || children)
      return problem(
        409,
        `category ${params.id} is in use; it has products or subcategories; move or delete them first`
      )
    this.store.categories.splice(index, 1)
    return new HttpResponse(null, { status: 204 })
  }

  private deleteTag({ params }: RouteCall): Response {
    const index = this.store.tags.findIndex((t) => t.id === params.id)
    if (index === -1) return reply(notFound("tag", params.id ?? ""))
    if (this.store.products.some((p) => p.tagIds.includes(params.id ?? "")))
      return problem(
        409,
        `tag ${params.id} is in use; remove it from its products first`
      )
    this.store.tags.splice(index, 1)
    return new HttpResponse(null, { status: 204 })
  }
}

function reply(rejection: Rejection): Response {
  return problem(rejection.status, rejection.detail)
}
