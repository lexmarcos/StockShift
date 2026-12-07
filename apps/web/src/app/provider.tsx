import { QueryClientProvider, type QueryClient } from "@tanstack/react-query"
import type { ReactNode } from "react"

import { ThemeProvider } from "@/components/theme-provider"

type AppProviderProps = { queryClient: QueryClient; children: ReactNode }

/**
 * Global providers. The query client comes in as a parameter, so tests give
 * each case a fresh one.
 *
 * @example <AppProvider queryClient={createQueryClient()}><RouterProvider … /></AppProvider>
 */
export function AppProvider({ queryClient, children }: AppProviderProps) {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ThemeProvider>
  )
}
