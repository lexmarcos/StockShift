import { RouterProvider } from "react-router"

import { createQueryClient } from "@/lib/react-query"
import { createToasts } from "@/lib/toasts"

import { AppProvider } from "./provider"
import { createAppRouter } from "./router"

const queryClient = createQueryClient()
const router = createAppRouter()
const toastManager = createToasts()

export function App() {
  return (
    <AppProvider queryClient={queryClient} toastManager={toastManager}>
      <RouterProvider router={router} />
    </AppProvider>
  )
}
