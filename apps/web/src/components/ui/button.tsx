import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

// pointer-coarse:min-h-11 / min-w-11: 44px touch targets on touch screens
// (Apple HIG minimum), so every button is easy to hit with a thumb.
//
// aria-pressed, and aria-checked (a radio that looks like a button): what is
// chosen looks the same whatever its variant, so a screen only says it and
// can't pick a fainter look. `dark:` repeats it because the outline's own
// dark colors would win otherwise.
const PRESSED =
  "aria-pressed:border-selected-border aria-pressed:bg-selected aria-pressed:text-selected-foreground aria-pressed:hover:bg-selected aria-pressed:hover:text-selected-foreground dark:aria-pressed:bg-selected dark:aria-pressed:hover:bg-selected"
const CHECKED =
  "aria-checked:border-selected-border aria-checked:bg-selected aria-checked:text-selected-foreground aria-checked:hover:bg-selected aria-checked:hover:text-selected-foreground dark:aria-checked:bg-selected dark:aria-checked:hover:bg-selected"

const buttonClasses = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-4xl border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 pointer-coarse:min-h-11 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/80",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:bg-transparent dark:hover:bg-input/30",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-link underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-9 gap-1.5 px-3 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5",
        xs: "h-6 gap-1 px-2.5 text-xs has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1 px-3 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        lg: "h-10 gap-1.5 px-4 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        icon: "size-9 pointer-coarse:min-w-11",
        "icon-xs":
          "size-6 pointer-coarse:min-w-11 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8 pointer-coarse:min-w-11",
        "icon-lg": "size-10 pointer-coarse:min-w-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

// cva only concatenates, so the base `border-transparent` and the outline
// variant's `border-border` would both stay and the later CSS rule would win
// (no border). `cn` resolves the conflict, as `Button` always did; links
// styled as buttons (`<Link className={buttonVariants(...)}>`) need it too.
function buttonVariants(
  variants?: Parameters<typeof buttonClasses>[0]
): string {
  return cn(buttonClasses(variants), PRESSED, CHECKED)
}

type ButtonSize = NonNullable<VariantProps<typeof buttonClasses>["size"]>
type IconSize = Extract<ButtonSize, `icon${string}`>

// An icon-only button is invisible to screen readers without a name, so the
// type requires `aria-label` whenever the size is an icon size.
type ButtonProps = ButtonPrimitive.Props &
  Omit<VariantProps<typeof buttonClasses>, "size"> &
  (
    | { size: IconSize; "aria-label": string }
    | { size?: Exclude<ButtonSize, IconSize> }
  )

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonProps) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={buttonVariants({ variant, size, className })}
      {...props}
    />
  )
}

export { Button, buttonVariants }
