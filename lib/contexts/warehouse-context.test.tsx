import { act, renderHook } from "@testing-library/react";
import { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WarehouseProvider, useWarehouse } from "./warehouse-context";

const mockPush = vi.fn();
const mockMutate = vi.fn();

const authState = vi.hoisted(() => ({
  activeWarehouseId: null as string | null,
  isAuthenticated: false,
  isLoading: false,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock("swr", () => ({
  useSWRConfig: () => ({ mutate: mockMutate }),
}));

vi.mock("@/lib/contexts/auth-context", () => ({
  useAuth: () => authState,
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <WarehouseProvider>{children}</WarehouseProvider>
);

describe("useWarehouse", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.activeWarehouseId = null;
    authState.isAuthenticated = false;
    authState.isLoading = false;
  });

  it("exposes the active warehouse reported by the authenticated session", () => {
    authState.isAuthenticated = true;
    authState.activeWarehouseId = "warehouse-server";

    const { result } = renderHook(() => useWarehouse(), { wrapper });

    expect(result.current.selectedWarehouseId).toBe("warehouse-server");
    expect(result.current.isWarehouseLoading).toBe(false);
  });

  it("optimistically selects a warehouse, revalidates auth/me and routes to sales", () => {
    authState.isAuthenticated = true;

    const { result } = renderHook(() => useWarehouse(), { wrapper });

    act(() => {
      result.current.setSelectedWarehouseId("warehouse-1");
    });

    expect(result.current.selectedWarehouseId).toBe("warehouse-1");
    expect(mockMutate).toHaveBeenCalledWith("auth/me");
    expect(mockPush).toHaveBeenCalledWith("/sales");
  });

  it("reports loading while the session is still resolving the warehouse", () => {
    authState.isLoading = true;
    authState.activeWarehouseId = null;

    const { result } = renderHook(() => useWarehouse(), { wrapper });

    expect(result.current.isWarehouseLoading).toBe(true);
    expect(result.current.selectedWarehouseId).toBeNull();
  });

  it("is not loading once the session resolves to no warehouse", () => {
    authState.isAuthenticated = true;
    authState.isLoading = false;
    authState.activeWarehouseId = null;

    const { result } = renderHook(() => useWarehouse(), { wrapper });

    expect(result.current.isWarehouseLoading).toBe(false);
    expect(result.current.selectedWarehouseId).toBeNull();
  });

  it("drops the optimistic selection once the session ends", () => {
    authState.isAuthenticated = true;

    const { result, rerender } = renderHook(() => useWarehouse(), { wrapper });

    act(() => {
      result.current.setSelectedWarehouseId("warehouse-1");
    });
    expect(result.current.selectedWarehouseId).toBe("warehouse-1");

    // Simulate logout: the session is gone and the server warehouse is null.
    authState.isAuthenticated = false;
    authState.activeWarehouseId = null;
    rerender();

    expect(result.current.selectedWarehouseId).toBeNull();
  });
});
