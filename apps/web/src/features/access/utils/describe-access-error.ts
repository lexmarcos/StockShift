import { ApiError } from "@/lib/api-client"
import { apiErrorMessage } from "@/lib/api-error-message"

/** Form fields an access error can point at (user and role forms). */
export type AccessField = "email" | "display_name" | "name"

/** Where a failed user/role call shows up: on a field or for the whole action. */
export type AccessErrorPlacement =
  | { at: "form"; message: string }
  | { at: "field"; field: AccessField; message: string }

export const ACCESS_MESSAGES = {
  lastOwner: "A empresa precisa de pelo menos um Dono ativo.",
  roleInUse:
    "Este papel está atribuído a usuários. Remova-o deles antes de apagar.",
  escalation: "Você não pode conceder permissões que não tem.",
  ownerOnly: "Só um Dono pode alterar outro Dono.",
  outranked:
    "Esta pessoa tem permissões que você não tem. Peça a alguém que tenha todas elas.",
  forbidden: "Você não tem permissão para fazer isso.",
  notFound: "Não encontrado (pode ter sido removido).",
  emailTaken: "Este e-mail já tem conta. Use outro.",
  roleNameTaken: "Já existe um papel com este nome. Escolha outro.",
  selfDisable: "Você não pode desativar a própria conta.",
  selfRoles:
    "Você não pode mudar os próprios papéis. Peça a outra pessoa que gerencia usuários.",
  selfReset: "Para trocar a sua senha, use Alterar senha em Conta.",
  defaultRole: "Papéis padrão não podem ser apagados.",
  ownerRole: "O papel Dono não pode ser alterado nem apagado.",
  conflict: "Os dados mudaram enquanto você editava. Atualize e tente de novo.",
  invalid: "Alguns dados não foram aceitos. Confira os campos e tente de novo.",
} as const

type Rule = {
  status: number
  /** Fragment of the API's English `detail` (identity `manage.rs`, migration 0006). */
  detail: string
  message: string
  field?: AccessField
}

// One status can mean several things (409: last owner, role in use, a
// self-rule…), so the API's detail picks the message. Order matters where
// fragments overlap. Unknown details fall back to a message per status, so
// a reworded API message degrades to generic copy, never to English.
const RULES: readonly Rule[] = [
  {
    status: 409,
    detail: "at least one active owner",
    message: ACCESS_MESSAGES.lastOwner,
  },
  {
    status: 409,
    detail: "assigned to users",
    message: ACCESS_MESSAGES.roleInUse,
  },
  {
    status: 409,
    detail: "email already registered",
    message: ACCESS_MESSAGES.emailTaken,
    field: "email",
  },
  {
    status: 409,
    detail: "role with this name",
    message: ACCESS_MESSAGES.roleNameTaken,
    field: "name",
  },
  {
    status: 409,
    detail: "disable yourself",
    message: ACCESS_MESSAGES.selfDisable,
  },
  { status: 409, detail: "your own roles", message: ACCESS_MESSAGES.selfRoles },
  { status: 409, detail: "/auth/password", message: ACCESS_MESSAGES.selfReset },
  { status: 409, detail: "default role", message: ACCESS_MESSAGES.defaultRole },
  { status: 409, detail: "owner role", message: ACCESS_MESSAGES.ownerRole },
  {
    status: 403,
    detail: "only an owner can manage an owner",
    message: ACCESS_MESSAGES.ownerOnly,
  },
  {
    status: 403,
    detail: "holds permissions you do not hold",
    message: ACCESS_MESSAGES.outranked,
  },
  {
    status: 403,
    detail: "you do not hold",
    message: ACCESS_MESSAGES.escalation,
  },
  { status: 403, detail: "owner role", message: ACCESS_MESSAGES.escalation },
]

const BY_STATUS: Readonly<Record<number, string>> = {
  403: ACCESS_MESSAGES.forbidden,
  404: ACCESS_MESSAGES.notFound,
  409: ACCESS_MESSAGES.conflict,
}

// A 422 detail starts with the field it rejected (identity-domain:
// `email "x" is invalid…`, `display_name "…" is invalid…`, `name "…"…`).
const FIELD_MESSAGES: ReadonlyArray<readonly [string, AccessField, string]> = [
  ["email ", "email", "E-mail inválido. Use o formato nome@empresa.com.br."],
  [
    "display_name ",
    "display_name",
    "Nome inválido. Use até 100 caracteres, em uma linha.",
  ],
  ["name ", "name", "Nome inválido. Use até 100 caracteres, em uma linha."],
]

function describeValidation(detail: string): AccessErrorPlacement {
  const match = FIELD_MESSAGES.find(([prefix]) => detail.startsWith(prefix))
  if (!match) return { at: "form", message: ACCESS_MESSAGES.invalid }
  return { at: "field", field: match[1], message: match[2] }
}

/**
 * A failed user or role call → pt-BR message and where it goes. Never shows
 * the API's English detail; 429/503/offline come from `apiErrorMessage`.
 *
 * @example describeAccessError(new ApiError(409, "company … must keep at least one active owner", null))
 * // { at: "form", message: "A empresa precisa de pelo menos um Dono ativo." }
 */
export function describeAccessError(error: unknown): AccessErrorPlacement {
  if (!(error instanceof ApiError)) {
    return { at: "form", message: apiErrorMessage(error) }
  }
  if (error.status === 422) return describeValidation(error.detail)
  const rule = RULES.find(
    (candidate) =>
      candidate.status === error.status &&
      error.detail.includes(candidate.detail)
  )
  if (rule?.field)
    return { at: "field", field: rule.field, message: rule.message }
  const message = rule?.message ?? BY_STATUS[error.status]
  return { at: "form", message: message ?? apiErrorMessage(error) }
}

/**
 * Just the sentence, for failures shown in a toast or an alert.
 *
 * @example notify({ tone: "error", title: accessErrorMessage(error) })
 */
export function accessErrorMessage(error: unknown): string {
  return describeAccessError(error).message
}
