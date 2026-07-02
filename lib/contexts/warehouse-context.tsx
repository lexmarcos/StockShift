"use client";

import {
  createContext,
  use,
  useEffect,
  useState,
  useSyncExternalStore,
  ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import { useAuth } from "@/lib/contexts/auth-context";

interface WarehouseContextValue {
  selectedWarehouseId: string | null;
  setSelectedWarehouseId: (id: string) => void;
  isWarehouseLoading: boolean;
}

const WarehouseContext = createContext<WarehouseContextValue | undefined>(undefined);

const subscribeToClientHydration = (onStoreChange: () => void): (() => void) => {
  onStoreChange();
  return () => undefined;
};

const getClientSnapshot = (): boolean => true;

const getServerSnapshot = (): boolean => false;

export const WarehouseProvider = ({ children }: { children: ReactNode }) => {
  // The server session (auth/me, backed by the httpOnly JWT cookies) is the source
  // of truth for the active warehouse, so it survives closing/reopening the PWA
  // without persisting anything sensitive in client storage.
  const { activeWarehouseId, isAuthenticated, isLoading: isAuthLoading } = useAuth();
  // Bridges the gap between a switch-warehouse call and the auth/me revalidation
  // that confirms it, so the UI updates instantly without a stale flash.
  const [optimisticWarehouseId, setOptimisticWarehouseId] = useState<string | null>(
    null,
  );
  const isClient = useSyncExternalStore(
    subscribeToClientHydration,
    getClientSnapshot,
    getServerSnapshot,
  );
  const { push } = useRouter();
  const { mutate } = useSWRConfig();

  // Never let an optimistic selection outlive the session; otherwise it could leak
  // to the next user who logs in on this same tab.
  useEffect(() => {
    if (!isAuthenticated) {
      setOptimisticWarehouseId(null);
    }
  }, [isAuthenticated]);

  const selectedWarehouseId = optimisticWarehouseId ?? activeWarehouseId;

  const setSelectedWarehouseId = (id: string) => {
    setOptimisticWarehouseId(id);
    // switch-warehouse already re-issued the token cookies with the new scope;
    // refetch auth/me so the server-confirmed warehouse replaces the optimistic one.
    mutate("auth/me");
    // Redirecionar para /sales após selecionar warehouse
    push("/sales");
  };

  // Distinguishes "still resolving the session" from "session has no warehouse", so
  // callers can wait instead of bouncing the user to warehouse selection on cold open.
  const isWarehouseLoading = isAuthLoading && selectedWarehouseId === null;

  if (!isClient) {
    return null;
  }

  return (
    <WarehouseContext.Provider
      value={{ selectedWarehouseId, setSelectedWarehouseId, isWarehouseLoading }}
    >
      {children}
    </WarehouseContext.Provider>
  );
};

export const useWarehouse = () => {
  const context = use(WarehouseContext);
  if (!context) {
    throw new Error("useWarehouse must be used within WarehouseProvider");
  }
  return context;
};
