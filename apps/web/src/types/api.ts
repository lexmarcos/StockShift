// Names for the API's DTOs. `openapi.ts` is generated from apps/api/openapi.json
// (`bun run api:types`); never edit it by hand, `bun run check` fails when it's stale.
import type { components } from "./openapi"

type Schemas = components["schemas"]

export type MeResponse = Schemas["MeResponse"]
export type LoginRequest = Schemas["LoginRequest"]
export type SignupRequest = Schemas["SignupRequest"]
export type ProblemDetails = Schemas["ProblemDetails"]
export type ChangePasswordRequest = Schemas["ChangePasswordRequest"]
