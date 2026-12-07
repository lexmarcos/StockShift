import { Loading03Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"

// Decorative: what is loading is said in text next to it (a button's
// "Entrando", or an <output> with sr-only text), so the icon is hidden from
// screen readers. strokeWidth is fixed; svg props type it as string | number,
// which HugeiconsIcon (number only) rejects.
function Spinner({
  className,
  ...props
}: Omit<React.ComponentProps<"svg">, "strokeWidth">) {
  return (
    <HugeiconsIcon
      icon={Loading03Icon}
      strokeWidth={2}
      data-slot="spinner"
      aria-hidden
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  )
}

export { Spinner }
