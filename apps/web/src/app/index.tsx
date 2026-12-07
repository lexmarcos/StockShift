import { RouterProvider } from "react-router"

import { createQueryClient } from "@/lib/react-query"

import { AppProvider } from "./provider"
import { createAppRouter } from "./router"

const queryClient = createQueryClient()
const router = createAppRouter()

export function App() {
  return (
    <AppProvider queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProvider>
  )
}
