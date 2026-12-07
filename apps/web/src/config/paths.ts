// Every route path and link lives here (CLAUDE.md "Routing"). URLs are pt-BR
// because people see them.

function withRedirect(path: string, redirectTo?: string | null): string {
  if (!redirectTo || redirectTo === "/") return path
  return `${path}?${new URLSearchParams({ redirectTo }).toString()}`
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
  // "Conta": the user's own administration (password now; company, users,
  // roles and settings later), outside the bottom tab bar.
  account: {
    password: {
      path: "/conta/senha",
      /** @example paths.account.password.getHref("/estoque") // "/conta/senha?redirectTo=%2Festoque" */
      getHref: (redirectTo?: string | null): string =>
        withRedirect("/conta/senha", redirectTo),
    },
  },
} as const
