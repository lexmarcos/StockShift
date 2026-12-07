import type { ReactNode } from "react"

import { StockShiftLogo } from "@/components/brand/stockshift-logo"
import { SAFE_AREA_BOTTOM } from "@/components/safe-area"
import { cn } from "@/lib/utils"

import { StockLabelArt } from "./stock-label-art"

type AuthLayoutProps = {
  title: string
  description: string
  children: ReactNode
}

/**
 * Login/signup frame. Phone: one column, the form's actions pinned to the
 * bottom of the screen, in thumb reach. Desktop: the form centered on the
 * left, a stock label on the right (from `lg`).
 *
 * @example <AuthLayout title="Entrar" description="…"><LoginForm /></AuthLayout>
 */
export function AuthLayout({ title, description, children }: AuthLayoutProps) {
  return (
    <div className="flex min-h-svh">
      <title>{`${title} · StockShift`}</title>
      <main
        className={cn(
          "flex flex-1 flex-col px-6 pt-[max(--spacing(6),env(safe-area-inset-top))]",
          SAFE_AREA_BOTTOM
        )}
      >
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col gap-10 motion-safe:animate-in motion-safe:duration-500 motion-safe:ease-fluid motion-safe:fade-in motion-safe:slide-in-from-bottom-2 md:my-auto md:flex-none">
          <StockShiftLogo />
          <header className="flex flex-col gap-2">
            <h1 className="text-3xl font-medium tracking-tight">{title}</h1>
            <p className="text-base text-muted-foreground">{description}</p>
          </header>
          {children}
        </div>
      </main>
      <aside className="hidden flex-1 items-center justify-center bg-muted p-12 lg:flex">
        <StockLabelArt />
      </aside>
    </div>
  )
}
