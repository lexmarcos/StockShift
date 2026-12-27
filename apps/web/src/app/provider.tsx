import { QueryClientProvider, type QueryClient } from "@tanstack/react-query"
import type { ReactNode } from "react"

import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/toast"
import { SessionExpiryWatcher } from "@/lib/auth"
import { NotifierProvider, type ToastManager } from "@/lib/toasts"

type AppProviderProps = {
  queryClient: QueryClient
  toastManager: ToastManager
  children: ReactNode
}

/**
 * Global providers. The query client and toast manager come in as
 * parameters, so tests give each case fresh ones. Toasts sit above the
 * router: one shown before a redirect stays visible after it. The app starts
 * light, whatever the phone's theme is.
 *
 * @example <AppProvider queryClient={createQueryClient()} toastManager={createToasts()}>…</AppProvider>
 */
export function AppProvider({
  queryClient,
  toastManager,
  children,
}: AppProviderProps) {
  return (
    <ThemeProvider defaultTheme="light">
      <QueryClientProvider client={queryClient}>
        <Toaster toastManager={toastManager}>
          <NotifierProvider notifier={toastManager}>
            <SessionExpiryWatcher notifier={toastManager} />
            {children}
          </NotifierProvider>
        </Toaster>
      </QueryClientProvider>
    </ThemeProvider>
  )
}
