"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Package,
  Tag,
  Folder,
  Settings,
  ArrowLeftRight,
  Activity,
  ShoppingCart,
  ClipboardCheck,
  ScanBarcode,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/contexts/auth-context";

type NavItem = {
  href: string;
  label: string;
  Icon: typeof Package;
  requiredPermission?: string;
  adminOnly?: boolean;
  devOnly?: boolean;
};

const IS_DEV = process.env.NODE_ENV === "development";

const navItems: NavItem[] = [
  {
    href: "/products",
    label: "Produtos",
    Icon: Package,
    requiredPermission: "products:read",
  },
  {
    href: "/price-check",
    label: "Consultar preço",
    Icon: ScanBarcode,
    requiredPermission: "batches:read",
  },
  {
    href: "/sales",
    label: "Vendas",
    Icon: ShoppingCart,
    requiredPermission: "sales:read",
  },
  {
    href: "/stock-movements",
    label: "Movimentações",
    Icon: Activity,
    requiredPermission: "stock_movements:read",
  },
  {
    href: "/transfers",
    label: "Transferências",
    Icon: ArrowLeftRight,
    requiredPermission: "transfers:read",
  },
  {
    href: "/brands",
    label: "Marcas",
    Icon: Tag,
    requiredPermission: "brands:read",
  },
  {
    href: "/categories",
    label: "Categorias",
    Icon: Folder,
    requiredPermission: "categories:read",
  },
  {
    href: "/exploratory-tests",
    label: "Testes",
    Icon: ClipboardCheck,
    devOnly: true,
  },
];

export const AppSidebar = ({ onNavigate }: { onNavigate?: () => void }) => {
  const pathname = usePathname();
  const { isAdmin, hasPermission } = useAuth();

  const visibleNavItems = navItems.filter((item) => {
    if (item.devOnly && !IS_DEV) return false;
    if (item.adminOnly && !isAdmin) return false;
    if (!item.requiredPermission) return true;
    return hasPermission(item.requiredPermission);
  });

  const canAccessSystem =
    isAdmin ||
    hasPermission("users:read") ||
    hasPermission("roles:read") ||
    hasPermission("permissions:read");

  const renderNavLink = (item: NavItem) => {
    const isActive =
      pathname === item.href || pathname.startsWith(`${item.href}/`);
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={onNavigate}
        aria-current={isActive ? "page" : undefined}
        className={cn(
          "flex items-center gap-3 rounded-sm px-3 py-3 text-sm md:gap-2 md:py-2 md:text-xs font-semibold uppercase tracking-wide",
          "border border-transparent text-muted-foreground/70 hover:bg-foreground/5 hover:text-foreground",
          isActive && "border-border/60 bg-foreground/10 text-foreground",
        )}
      >
        <item.Icon className="h-4 w-4 md:h-3.5 md:w-3.5" />
        <span>{item.label}</span>
      </Link>
    );
  };

  const isSystemActive =
    pathname === "/system" || pathname.startsWith("/system/");

  return (
    <nav className="flex flex-col flex-1">
      {/* Main navigation */}
      <div className="space-y-2 flex-1">
        {visibleNavItems.map(renderNavLink)}
      </div>

      {/* System section - bottom */}
      {canAccessSystem && (
        <div className="pt-4 mt-4 border-t border-border/40">
          <Link
            href="/system"
            onClick={onNavigate}
            aria-current={isSystemActive ? "page" : undefined}
            className={cn(
              "flex items-center gap-3 rounded-sm px-3 py-3 text-sm md:gap-2 md:py-2 md:text-xs font-semibold uppercase tracking-wide",
              "border border-transparent text-muted-foreground/70 hover:bg-foreground/5 hover:text-foreground",
              isSystemActive &&
                "border-border/60 bg-foreground/10 text-foreground",
            )}
          >
            <Settings className="h-4 w-4 md:h-3.5 md:w-3.5" />
            <span>Gerenciamento do sistema</span>
          </Link>
        </div>
      )}
    </nav>
  );
};
