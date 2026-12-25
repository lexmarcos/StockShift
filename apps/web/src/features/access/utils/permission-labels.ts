// pt-BR names for the API's permission codes (`GET /permissions`). A code
// added to the API before it gets a name here shows as the code itself:
// visible and usable, never hidden.
const PERMISSION_LABELS: Readonly<Record<string, string>> = {
  "users.manage": "Gerenciar usuários",
  "roles.manage": "Gerenciar papéis",
  "catalog.manage": "Gerenciar produtos, marcas e categorias",
  "stock.manage": "Dar entrada e baixa no estoque",
  "stores.manage": "Gerenciar lojas, equipes e preços por loja",
  "sales.create": "Vender e cadastrar clientes",
  "sales.cancel": "Cancelar vendas",
  "costs.view": "Ver custos e lucro",
  "settings.manage": "Alterar configurações da empresa",
  "reports.view": "Ver relatórios de vendas e de estoque",
}

/**
 * The pt-BR label of a permission code, or the code when it has none yet.
 *
 * @example permissionLabel("users.manage") // "Gerenciar usuários"
 */
export function permissionLabel(code: string): string {
  return PERMISSION_LABELS[code] ?? code
}
