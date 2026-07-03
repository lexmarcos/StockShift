import {
  AlertTriangle,
  Archive,
  CalendarDays,
  CheckCircle2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export const STATUS_ICON_MAP: Record<string, LucideIcon> = {
  expired: AlertTriangle,
  expiring: CalendarDays,
  low_stock: Archive,
  ok: CheckCircle2,
};
