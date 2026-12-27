// Every route path and link lives here (CLAUDE.md "Routing"). URLs are pt-BR
// because people see them.

function withRedirect(path: string, redirectTo?: string | null): string {
  if (!redirectTo || redirectTo === "/") return path
  return `${path}?${new URLSearchParams({ redirectTo }).toString()}`
}

/** `?lojas=todas`: every store she reaches instead of the current one (`useStoreScope`). */
export const ALL_STORES_PARAM = "lojas"
export const ALL_STORES_VALUE = "todas"
/** `?mes=2026-11`: the month a report shows (absent = the current one). */
export const MONTH_PARAM = "mes"

type ReportFilters = { allStores?: boolean; month?: string | null }

/** Links between reports keep the filters: the stores and the month. */
function withReportFilters(path: string, filters: ReportFilters): string {
  const query = new URLSearchParams()
  if (filters.allStores) query.set(ALL_STORES_PARAM, ALL_STORES_VALUE)
  if (filters.month) query.set(MONTH_PARAM, filters.month)
  const search = query.toString()
  return search ? `${path}?${search}` : path
}

/** @example report("/relatorios/perdas").getHref({ month: "2026-11" }) // "/relatorios/perdas?mes=2026-11" */
function report<const Path extends string>(path: Path) {
  return {
    path,
    getHref: (filters: ReportFilters = {}): string =>
      withReportFilters(path, filters),
  }
}

export const paths = {
  home: {
    path: "/",
    getHref: (): string => "/",
  },
  auth: {
    login: {
      path: "/entrar",
      /** @example paths.auth.login.getHref("/estoque") // "/entrar?redirectTo=%2Festoque" */
      getHref: (redirectTo?: string | null): string =>
        withRedirect("/entrar", redirectTo),
    },
    signup: {
      path: "/criar-conta",
      getHref: (redirectTo?: string | null): string =>
        withRedirect("/criar-conta", redirectTo),
    },
  },
  // "Produtos": the catalog. Static segments ("novo", "marcas") outrank
  // `:productId` in React Router's ranking, so they never read as an id.
  catalog: {
    products: {
      path: "/produtos",
      getHref: (): string => "/produtos",
    },
    newProduct: {
      path: "/produtos/novo",
      /** @example paths.catalog.newProduct.getHref("7891000315507") // "/produtos/novo?codigo=7891000315507" */
      getHref: (barcode?: string): string =>
        barcode
          ? `/produtos/novo?codigo=${encodeURIComponent(barcode)}`
          : "/produtos/novo",
    },
    product: {
      path: "/produtos/:productId",
      /** @example paths.catalog.product.getHref("p-1") // "/produtos/p-1" */
      getHref: (productId: string): string =>
        `/produtos/${encodeURIComponent(productId)}`,
    },
    editProduct: {
      path: "/produtos/:productId/editar",
      getHref: (productId: string): string =>
        `/produtos/${encodeURIComponent(productId)}/editar`,
    },
    brands: {
      path: "/produtos/marcas",
      getHref: (): string => "/produtos/marcas",
    },
    categories: {
      path: "/produtos/categorias",
      getHref: (): string => "/produtos/categorias",
    },
  },
  // "Estoque": stock per store, entries, units (each label's code),
  // write-offs, transfers between stores and stock counts.
  stock: {
    home: {
      path: "/estoque",
      getHref: (): string => "/estoque",
    },
    newEntry: {
      path: "/estoque/entrada",
      getHref: (): string => "/estoque/entrada",
    },
    // "Produto novo": a product registered from "Dar entrada" with its line
    // (a page of the entry, so Estoque stays selected).
    newEntryProduct: {
      path: "/estoque/entrada/produto-novo",
      /**
       * `code`: the barcode read; `name`: the text a search didn't find.
       *
       * @example paths.stock.newEntryProduct.getHref({ code: "7891000315507" }) // "/estoque/entrada/produto-novo?codigo=7891000315507"
       * @example paths.stock.newEntryProduct.getHref({ name: "batom" }) // "/estoque/entrada/produto-novo?nome=batom"
       */
      getHref: (
        from: { code?: string | null; name?: string | null } = {}
      ): string => {
        const query = new URLSearchParams()
        if (from.code) query.set("codigo", from.code)
        if (from.name) query.set("nome", from.name)
        const search = query.toString()
        const path = "/estoque/entrada/produto-novo"
        return search ? `${path}?${search}` : path
      },
    },
    entries: {
      path: "/estoque/entradas",
      getHref: (): string => "/estoque/entradas",
    },
    entry: {
      path: "/estoque/entradas/:entryId",
      /** @example paths.stock.entry.getHref("e-1") // "/estoque/entradas/e-1" */
      getHref: (entryId: string): string =>
        `/estoque/entradas/${encodeURIComponent(entryId)}`,
    },
    unit: {
      path: "/estoque/unidades/:code",
      /** @example paths.stock.unit.getHref("7K3QX9A") // "/estoque/unidades/7K3QX9A" */
      getHref: (code: string): string =>
        `/estoque/unidades/${encodeURIComponent(code)}`,
    },
    variant: {
      path: "/estoque/variantes/:variantId",
      getHref: (variantId: string): string =>
        `/estoque/variantes/${encodeURIComponent(variantId)}`,
    },
    writeOff: {
      path: "/estoque/baixa",
      getHref: (): string => "/estoque/baixa",
    },
    // "nova" outranks `:transferId` (static segments win), like "novo" in Produtos.
    transfers: {
      path: "/estoque/transferencias",
      getHref: (): string => "/estoque/transferencias",
    },
    newTransfer: {
      path: "/estoque/transferencias/nova",
      getHref: (): string => "/estoque/transferencias/nova",
    },
    transfer: {
      path: "/estoque/transferencias/:transferId",
      /** @example paths.stock.transfer.getHref("t-1") // "/estoque/transferencias/t-1" */
      getHref: (transferId: string): string =>
        `/estoque/transferencias/${encodeURIComponent(transferId)}`,
    },
    counts: {
      path: "/estoque/contagens",
      getHref: (): string => "/estoque/contagens",
    },
    count: {
      path: "/estoque/contagens/:countId",
      /** @example paths.stock.count.getHref("c-1") // "/estoque/contagens/c-1" */
      getHref: (countId: string): string =>
        `/estoque/contagens/${encodeURIComponent(countId)}`,
    },
  },
  // "Vendas": selling in the current store, the sales of her stores and the
  // company's customers, who is late on fiado, the card charges no sale used
  // and the payment links. "nova", "clientes", "atrasados", "cobrancas" and
  // "links" outrank `:saleId`, "novo" outranks `:customerId` (static segments
  // win).
  sales: {
    list: {
      path: "/vendas",
      getHref: (): string => "/vendas",
    },
    newSale: {
      path: "/vendas/nova",
      getHref: (): string => "/vendas/nova",
    },
    sale: {
      path: "/vendas/:saleId",
      /** @example paths.sales.sale.getHref("s-1") // "/vendas/s-1" */
      getHref: (saleId: string): string =>
        `/vendas/${encodeURIComponent(saleId)}`,
    },
    late: {
      path: "/vendas/atrasados",
      getHref: (): string => "/vendas/atrasados",
    },
    charges: {
      path: "/vendas/cobrancas",
      getHref: (): string => "/vendas/cobrancas",
    },
    paymentLinks: {
      path: "/vendas/links",
      getHref: (): string => "/vendas/links",
    },
    paymentLink: {
      path: "/vendas/links/:linkId",
      /** @example paths.sales.paymentLink.getHref("l-1") // "/vendas/links/l-1" */
      getHref: (linkId: string): string =>
        `/vendas/links/${encodeURIComponent(linkId)}`,
    },
    // Where InfinitePay's app comes back to, in whatever browser it opens:
    // public, outside "/vendas" and its guards.
    chargeReturn: {
      path: "/retorno-infinitepay",
      getHref: (): string => "/retorno-infinitepay",
    },
    customers: {
      path: "/vendas/clientes",
      getHref: (): string => "/vendas/clientes",
    },
    newCustomer: {
      path: "/vendas/clientes/novo",
      getHref: (): string => "/vendas/clientes/novo",
    },
    importCard: {
      path: "/vendas/clientes/importar-ficha",
      getHref: (): string => "/vendas/clientes/importar-ficha",
    },
    customer: {
      path: "/vendas/clientes/:customerId",
      /** @example paths.sales.customer.getHref("c-1") // "/vendas/clientes/c-1" */
      getHref: (customerId: string): string =>
        `/vendas/clientes/${encodeURIComponent(customerId)}`,
    },
    editCustomer: {
      path: "/vendas/clientes/:customerId/editar",
      getHref: (customerId: string): string =>
        `/vendas/clientes/${encodeURIComponent(customerId)}/editar`,
    },
    recordOldDebt: {
      path: "/vendas/clientes/:customerId/divida-antiga",
      getHref: (customerId: string): string =>
        `/vendas/clientes/${encodeURIComponent(customerId)}/divida-antiga`,
    },
  },
  // "Relatórios": one page per question, reached from "Início" (which stays
  // selected), Vendas and Estoque.
  reports: {
    index: report("/relatorios"),
    month: report("/relatorios/mes"),
    ranking: report("/relatorios/marcas-e-produtos"),
    fiado: report("/relatorios/fiado"),
    expiring: report("/relatorios/vencendo"),
    runningLow: report("/relatorios/acabando"),
    stockValue: report("/relatorios/valor-do-estoque"),
    losses: report("/relatorios/perdas"),
  },
  // "Conta": the user's profile and the company's administration (users,
  // roles, settings, password), reached from the "Conta" tab.
  account: {
    root: {
      path: "/conta",
      getHref: (): string => "/conta",
    },
    password: {
      path: "/conta/senha",
      /** @example paths.account.password.getHref("/estoque") // "/conta/senha?redirectTo=%2Festoque" */
      getHref: (redirectTo?: string | null): string =>
        withRedirect("/conta/senha", redirectTo),
    },
    users: {
      path: "/conta/usuarios",
      getHref: (): string => "/conta/usuarios",
    },
    roles: {
      path: "/conta/papeis",
      getHref: (): string => "/conta/papeis",
    },
    stores: {
      path: "/conta/lojas",
      getHref: (): string => "/conta/lojas",
    },
    settings: {
      path: "/conta/configuracoes",
      getHref: (): string => "/conta/configuracoes",
    },
    // Temporary: tries the camera scanner until a real screen (inventory)
    // uses it. Remove with `app/routes/account/scanner-test.tsx`.
    scannerTest: {
      path: "/conta/leitor",
      getHref: (): string => "/conta/leitor",
    },
    // Temporary, both: what InfinitePay's app sends back. Remove with
    // `app/routes/infinitepay-test/`.
    infinitePayTest: {
      path: "/conta/teste-infinitepay",
      getHref: (): string => "/conta/teste-infinitepay",
    },
    // Public, short enough to type into Safari.
    infinitePayTestReturn: {
      path: "/teste-retorno",
      getHref: (): string => "/teste-retorno",
    },
  },
} as const
