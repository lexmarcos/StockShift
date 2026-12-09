// Names for the API's DTOs. `openapi.ts` is generated from apps/api/openapi.json
// (`bun run api:types`); never edit it by hand, `bun run check` fails when it's stale.
import type { components, operations } from "./openapi"

type Schemas = components["schemas"]

export type MeResponse = Schemas["MeResponse"]
export type LoginRequest = Schemas["LoginRequest"]
export type SignupRequest = Schemas["SignupRequest"]
export type ProblemDetails = Schemas["ProblemDetails"]
export type ChangePasswordRequest = Schemas["ChangePasswordRequest"]
export type UserView = Schemas["UserView"]
export type UserStatus = Schemas["UserStatus"]
export type RoleRef = Schemas["RoleRef"]
export type RoleView = Schemas["RoleView"]
export type SystemRole = Schemas["SystemRole"]
export type CreateUserRequest = Schemas["CreateUserRequest"]
export type CreatedUserResponse = Schemas["CreatedUserResponse"]
export type UpdateUserRequest = Schemas["UpdateUserRequest"]
export type TemporaryPasswordResponse = Schemas["TemporaryPasswordResponse"]
export type CreateRoleRequest = Schemas["CreateRoleRequest"]
export type UpdateRoleRequest = Schemas["UpdateRoleRequest"]

// Catalog.
export type NamedRef = Schemas["NamedRef"]
export type Brand = Schemas["Brand"]
export type CategoryNode = Schemas["CategoryNode"]
export type CategoryRef = Schemas["CategoryRef"]
export type Tag = Schemas["Tag"]
export type Photo = Schemas["Photo"]
export type Variant = Schemas["Variant"]
export type ProductSummary = Schemas["ProductSummary"]
export type Product = Schemas["Product"]
export type ProductPage = Schemas["ProductPage"]
export type PriceChange = Schemas["PriceChange"]
export type UserRef = Schemas["UserRef"]
export type BarcodeMatch = Schemas["BarcodeMatch"]
export type NameRequest = Schemas["NameRequest"]
export type CreateCategoryRequest = Schemas["CreateCategoryRequest"]
export type CreateProductRequest = Schemas["CreateProductRequest"]
export type NewVariantRequest = Schemas["NewVariantRequest"]
export type UpdateProductRequest = Schemas["UpdateProductRequest"]
export type UpdateVariantRequest = Schemas["UpdateVariantRequest"]
export type PhotoOrderRequest = Schemas["PhotoOrderRequest"]
/** `GET /catalog/products` query string. */
export type ProductListQuery = NonNullable<
  operations["list_products"]["parameters"]["query"]
>
